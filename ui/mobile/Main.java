package org.jalium.mobile;

import android.app.Activity;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.os.*;
import android.text.*;
import android.util.Log;
import android.util.TypedValue;
import android.view.*;
import android.view.inputmethod.*;
import android.widget.*;
import java.io.*;
import java.nio.*;
import java.nio.charset.*;
import java.util.*;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;

public class Main extends Activity implements SurfaceHolder.Callback, Choreographer.FrameCallback {
    static { System.loadLibrary("jalium"); }
    static native long create(String path,byte[] glyphs);
    static byte[] systemGlyphs(){
        ByteBuffer bytes=ByteBuffer.allocate(2048+512*512).order(ByteOrder.LITTLE_ENDIAN);
        Bitmap sheet=Bitmap.createBitmap(512,512,Bitmap.Config.ALPHA_8);
        Canvas canvas=new Canvas(sheet);
        Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL));
        paint.setTextSize(26);
        canvas.drawRect(0,0,4,4,paint);
        StringBuilder chars=new StringBuilder("□");
        for(char c=32;c<127;++c)chars.append(c);
        chars.append("光景晨暮色海湾山月湖岛夜天空日落朝阳星河大地你好世界绘制文字矩形窗口启动点击关闭大小缩放显示按钮切换选择确认取消返回完成测试语言系统基础界面渲染苹果设备平台自研软件主题中文亮暗浅深编辑器文件打开保存新建复制粘贴撤销重做帮助关于，。！？：·—（）");
        for(int slot=1;slot<=chars.length();slot++){
            int x=slot%16*32,y=slot/16*32;
            String s=String.valueOf(chars.charAt(slot-1));
            canvas.save();canvas.clipRect(x,y,x+32,y+32);
            canvas.drawText(s,x+3,y+25,paint);canvas.restore();
            bytes.position(slot*8);
            bytes.putInt(s.charAt(0)).putInt(Math.round(paint.measureText(s)*64));
        }
        bytes.position(2048);
        sheet.copyPixelsToBuffer(bytes);
        sheet.recycle();
        return bytes.array();
    }
    static native void destroy(long ptr);
    static native void surface(long ptr,Surface s);
    static native int frame(long ptr,int kind,int w,int h,int x,int y,int flags,int pw,int ph,byte[] text,ByteBuffer out);
    long ptr,last;
    int pw,ph,w,h,contact=-1;
    boolean active,attached,scheduled,updating,started,retrying;
    FrameLayout root,overlay;
    boolean resuming;
    SurfaceView view;
    final ByteBuffer nodes=ByteBuffer.allocateDirect(270000).order(ByteOrder.LITTLE_ENDIAN);
    final Map<Integer,TextView> views=new HashMap<>();
    final ExecutorService io=Executors.newSingleThreadExecutor();
    int request,operation;
    byte[] payload;
    Runnable pending;
    static final String TAG="Jalium";
    static final Charset UTF8=StandardCharsets.UTF_8;
    int px(float amount){return Math.round(amount*pw/w);}
    int py(float amount){return Math.round(amount*ph/h);}
    int flags(){
        boolean night=(getResources().getConfiguration().uiMode&48)==32;
        return (night?16:0)|(android.animation.ValueAnimator.areAnimatorsEnabled()?0:8);
    }
    @Override public void onCreate(Bundle saved){
        super.onCreate(saved);
        try{
            for(String file:getAssets().list("")){
                if(!file.endsWith(".spv")&&!file.equals("scene.wasm"))continue;
                try(InputStream in=getAssets().open(file);OutputStream out=openFileOutput(file,MODE_PRIVATE)){
                    byte[] buf=new byte[16384];
                    for(int n;(n=in.read(buf))!=-1;)out.write(buf,0,n);
                }
            }
            ptr=create(getFilesDir().getAbsolutePath(),systemGlyphs());
        }catch(Exception e){fatal(e.toString());return;}
        root=new FrameLayout(this);
        root.setBackgroundColor(0xff0d1727);
        FrameLayout shell=new FrameLayout(this);
        shell.setBackgroundColor(0xff0d1727);
        shell.addView(root);
        shell.setOnApplyWindowInsetsListener((v,i)->{
            v.setPadding(i.getStableInsetLeft(),i.getStableInsetTop(),i.getStableInsetRight(),i.getStableInsetBottom());
            return i;
        });
        view=new SurfaceView(this);
        view.getHolder().setFormat(PixelFormat.RGBA_8888);
        view.getHolder().addCallback(this);
        view.setOnTouchListener(this::touch);
        root.addView(view);
        overlay=new FrameLayout(this);
        root.addView(overlay);
        setContentView(shell);
    }
    void fatal(String error){
        Log.e(TAG,error);
        active=false;stopClock();
        TextView label=new TextView(this);
        label.setText("Jalium 无法显示。请检查 Vulkan 和应用资源。\n"+error);
        label.setPadding(45,120,45,20);
        setContentView(label);
    }
    @Override public void surfaceCreated(SurfaceHolder holder){}
    @Override public void surfaceChanged(SurfaceHolder holder,int format,int width,int height){
        if(width<=0||height<=0||ptr==0)return;
        cancel();
        pw=width;ph=height;
        float scale=getResources().getDisplayMetrics().density;
        w=Math.max(280,Math.round(pw/scale));h=Math.max(w>=520?306:480,Math.round(ph/scale));
        try{surface(ptr,holder.getSurface());attached=true;}
        catch(Exception e){fatal(e.toString());return;}
        root.post(()->{
            if(!attached||!active)return;
            send(started?(resuming?19:15):1,0,0,null);
            resuming=false;drain();
        });
    }
    @Override public void surfaceDestroyed(SurfaceHolder holder){
        cancel();stopClock();attached=false;
        if(ptr!=0)surface(ptr,null);
    }
    @Override public void onConfigurationChanged(Configuration config){
        super.onConfigurationChanged(config);
        if(root!=null)root.post(()->send(15,0,0,null));
    }
    @Override public void onResume(){
        super.onResume();active=true;
        resuming=started;
        if(attached){send(started?19:1,0,0,null);resuming=false;}
        drain();
    }
    @Override public void onPause(){
        cancel();
        if(started&&active)send(18,0,0,null);
        active=false;stopClock();super.onPause();
    }
    @Override public void onDestroy(){
        active=false;stopClock();io.shutdown();
        if(ptr!=0){destroy(ptr);ptr=0;}
        super.onDestroy();
    }
    void drain(){if(active&&attached&&!resuming&&pending!=null){Runnable next=pending;pending=null;next.run();}}
    void stopClock(){
        Choreographer.getInstance().removeFrameCallback(this);
        scheduled=false;last=0;
    }
    @Override public void doFrame(long now){
        scheduled=false;
        if(!active||!attached)return;
        int elapsed=last==0?16:(int)Math.min(3600000,Math.max(1,(now-last)/1000000));
        last=now;send(17,elapsed,0,null);
    }
    void cancel(){if(contact>=0){contact=-1;send(13,0,0,null);}}
    boolean touch(View v,MotionEvent e){
        int type=e.getActionMasked();
        if(type==MotionEvent.ACTION_CANCEL){cancel();return true;}
        if(type==MotionEvent.ACTION_DOWN)contact=e.getPointerId(0);
        int i=e.findPointerIndex(contact);
        if(i<0||type==MotionEvent.ACTION_POINTER_DOWN||type==MotionEvent.ACTION_POINTER_UP&&e.getActionIndex()!=i)return true;
        boolean up=type==1||type==6;
        if(!views.isEmpty()||up)send(views.isEmpty()?2:up?12:type==0?11:16,Math.max(0,Math.min(w,(int)(e.getX(i)*w/pw))),Math.max(0,Math.min(h,(int)(e.getY(i)*h/ph))),null);
        if(Log.isLoggable(TAG,Log.DEBUG))Log.d(TAG,"input_ms="+(SystemClock.uptimeMillis()-e.getEventTime()));
        if(up)contact=-1;
        return true;
    }
    @Override public boolean onKeyDown(int key,KeyEvent e){
        if(key>=19&&key<=22&&!(getCurrentFocus() instanceof EditText)){
            send(10,new int[]{38,40,37,39}[key-19],0,null);return true;
        }
        return super.onKeyDown(key,e);
    }
    void send(int kind,int x,int y,byte[] data){
        if(!active||!attached||updating||ptr==0)return;
        updating=true;
        try{
            long start=System.nanoTime();
            int result=frame(ptr,kind,w,h,x,y,flags()|(kind>=11&&kind<=13||kind==16?64:0),pw,ph,data,nodes);
            if(result==-2&&!retrying){
                retrying=true;
                try{surface(ptr,view.getHolder().getSurface());result=frame(ptr,15,w,h,0,0,flags(),pw,ph,null,nodes);}
                finally{retrying=false;}
            }
            if(result<0){fatal("帧提交失败 "+result);return;}
            started=true;
            if(kind==18){if(Log.isLoggable(TAG,Log.DEBUG))Log.d(TAG,"suspended");return;}
            update(result&1023);
            if((result&1024)!=0&&(flags()&8)==0){
                if(!scheduled){scheduled=true;Choreographer.getInstance().postFrameCallback(this);}
            }else stopClock();
            if(Log.isLoggable(TAG,Log.DEBUG))Log.d(TAG,"frame "+kind+" "+pw+"x"+ph+" us="+((System.nanoTime()-start)/1000));
        }catch(Exception e){fatal(e.toString());}
        finally{updating=false;}
    }
    String bytes(int n){
        byte[] b=new byte[n];nodes.get(b);return new String(b,UTF8);
    }
    void update(int count){
        nodes.rewind();
        HashSet<Integer> live=new HashSet<>();
        view.setClickable(count==0);
        for(int j=0;j<count;j++){
            int x=nodes.getInt(),y=nodes.getInt(),width=nodes.getInt(),height=nodes.getInt();
            int id=nodes.getInt(),role=nodes.getInt(),f=nodes.getInt(),font=nodes.getInt(),ink=nodes.getInt();
            int n=nodes.getInt(),m=nodes.getInt();
            String name=bytes(n),value=bytes(m);
            if(role==1||role==13)continue;
            live.add(id);
            TextView t=views.get(id);
            if(t!=null&&(int)t.getTag()!=role){overlay.removeView(t);views.remove(id);t=null;}
            if(t==null){
                t=make(role,id);t.setTag(role);views.put(id,t);overlay.addView(t);
            }
            FrameLayout.LayoutParams pos=new FrameLayout.LayoutParams(px(x+width)-px(x),py(y+height)-py(y));
            pos.leftMargin=px(x);pos.topMargin=py(y);
            FrameLayout.LayoutParams prev=(FrameLayout.LayoutParams)t.getLayoutParams();
            if(prev.leftMargin!=pos.leftMargin||prev.topMargin!=pos.topMargin||prev.width!=pos.width||prev.height!=pos.height)t.setLayoutParams(pos);
            t.setTextSize(TypedValue.COMPLEX_UNIT_PX,px(font));t.setTextColor(ink);
            t.setTypeface(Typeface.DEFAULT, ((f&16)!=0?Typeface.BOLD:0)|(role==2&&(f&32)!=0?Typeface.ITALIC:0));
            t.setGravity(Gravity.CENTER_VERTICAL|((f&8)!=0?Gravity.CENTER_HORIZONTAL:Gravity.START));
            t.setSelected((f&2)!=0);t.setEnabled((f&1)==0);
            t.setVisibility((f&64)!=0?View.INVISIBLE:View.VISIBLE);
            t.setContentDescription(role==3&&!value.isEmpty()?value:name);
            if(role==14||role==15)t.setOnClickListener(v->choose(role,id,value));
            if(role==4)t.setPadding(0,0,px(52),0);
            if(role==5){
                if(!t.hasFocus()&&!t.getText().toString().equals(value))t.setText(value);
            }else if(role!=8&&!t.getText().toString().equals(name))t.setText(name);
        }
        for(int id:new ArrayList<>(views.keySet()))if(!live.contains(id))overlay.removeView(views.remove(id));
    }
    TextView make(int role,int id){
        boolean action=role==3||role==4||role>=9;
        TextView t=role==5?new EditText(this){
            @Override public InputConnection onCreateInputConnection(EditorInfo info){
                InputConnection base=super.onCreateInputConnection(info);
                if(base==null)return null;
                EditText field=this;
                return new InputConnectionWrapper(base,false){
                    @Override public boolean finishComposingText(){
                        boolean ok=super.finishComposingText();
                        if(ok)field.post(()->commit(field,id));
                        return ok;
                    }
                };
            }
        }:role==4?new Button(this){
            final Paint brush=new Paint(Paint.ANTI_ALIAS_FLAG);
            @Override public void onInitializeAccessibilityNodeInfo(android.view.accessibility.AccessibilityNodeInfo info){
                super.onInitializeAccessibilityNodeInfo(info);
                info.setClassName("android.widget.Switch");
                info.setCheckable(true);info.setChecked(isSelected());
            }
            @Override protected void onDraw(Canvas canvas){
                super.onDraw(canvas);
                float left=getWidth()-px(46),cy=getHeight()/2f,r=px(13);
                brush.setColor(isSelected()?0xff145b60:0xff687780);
                canvas.drawRoundRect(left,cy-r,left+px(44),cy+r,r,r,brush);
                brush.setColor(Color.WHITE);
                canvas.drawCircle(left+px(isSelected()?31:13),cy,px(10),brush);
            }
        }:action?new Button(this):new TextView(this);
        t.setBackground(null);t.setSingleLine();t.setAllCaps(false);t.setIncludeFontPadding(false);
        t.setMinHeight(0);t.setMinWidth(0);t.setMinimumWidth(0);t.setMinimumHeight(0);
        t.setPadding(role==5?px(10):0,0,0,0);
        if(role==7)t.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        if(role==6&&Build.VERSION.SDK_INT>=28)t.setAccessibilityHeading(true);
        if(role==5){
            EditText field=(EditText)t;
            field.addTextChangedListener(new TextWatcher(){
                public void beforeTextChanged(CharSequence s,int start,int count,int after){}
                public void onTextChanged(CharSequence s,int start,int before,int count){}
                public void afterTextChanged(Editable s){if(!updating)field.post(()->commit(field,id));}
            });
        }
        if(action)t.setOnClickListener(v->{if(getCurrentFocus() instanceof EditText)getCurrentFocus().clearFocus();send(6,id,0,null);});
        if(action||role==5)t.setOnFocusChangeListener((v,focus)->{
            GradientDrawable border=new GradientDrawable();border.setCornerRadius(px(12));
            border.setStroke(px(2),0xff338db7);
            v.setBackground(focus?border:null);
            if(!focus&&role==5&&!updating)commit((EditText)v,id,true);
            send(focus?8:9,id,0,null);
        });
        return t;
    }
    void commit(EditText field,int id){commit(field,id,false);}
    void commit(EditText field,int id,boolean leaving){
        if(views.get(id)!=field||(!leaving&&!field.hasFocus()))return;
        Editable s=field.getText();
        if(!leaving&&BaseInputConnection.getComposingSpanStart(s)>=0)return;
        byte[] data=s.toString().getBytes(UTF8);
        if(data.length>4096||s.toString().contains("\0")){if(!leaving){field.clearFocus();return;}send(1,0,0,null);toast("题字过长或格式不支持");return;}
        send(7,id,0,data);
    }

    void toast(String s){Toast.makeText(this,s,Toast.LENGTH_SHORT).show();}
    void choose(int role,int id,String value){
        if(operation!=0)return;
        if(getCurrentFocus() instanceof EditText)getCurrentFocus().clearFocus();
        request=id;operation=role;payload=value.getBytes(UTF8);
        Intent intent=new Intent(role==14?Intent.ACTION_OPEN_DOCUMENT:Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE).setType("text/plain");
        if(role==15)intent.putExtra(Intent.EXTRA_TITLE,"Jalium.txt");
        try{startActivityForResult(intent,101);}
        catch(Exception e){finishFile(2,null);}
    }
    @Override protected void onActivityResult(int code,int result,Intent data){
        super.onActivityResult(code,result,data);
        if(code!=101||operation==0)return;
        if(result!=RESULT_OK||data==null||data.getData()==null){finishFile(1,null);return;}
        io.execute(()->{
            try{
                if(operation==15){
                    try(OutputStream out=getContentResolver().openOutputStream(data.getData(),"wt")){out.write(payload);}
                    finishFile(0,null);
                }else{
                    byte[] buf=new byte[4097];int n=0;
                    try(InputStream in=getContentResolver().openInputStream(data.getData())){
                        while(n<buf.length){int k=in.read(buf,n,buf.length-n);if(k<0)break;n+=k;}
                    }
                    if(n>4096){finishFile(75,null);return;}
                    String s=UTF8.newDecoder().decode(ByteBuffer.wrap(buf,0,n)).toString();
                    if(s.startsWith("\ufeff"))s=s.substring(1);
                    if(s.contains("\0")){finishFile(65,null);return;}
                    finishFile(0,s.getBytes(UTF8));
                }
            }catch(CharacterCodingException e){finishFile(65,null);}
             catch(Exception e){finishFile(2,null);}
        });
    }
    void finishFile(int result,byte[] content){
        runOnUiThread(()->{
            if(ptr==0)return;
            pending=()->{
                operation=0;payload=null;
                send(content!=null?20:21,request,result,content);
                toast(result==1?"已取消":result==75?"文件超过 4096 字节":result==65?"需要 UTF-8 纯文本":
                      result!=0?"文件不可用":content!=null?"已导入文本":"已保存");
            };
            drain();
        });
    }
}
