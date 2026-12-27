package org.jalium.mobile;

import android.app.Activity;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.os.*;
import android.text.*;
import android.text.style.ForegroundColorSpan;
import android.util.Log;
import android.util.TypedValue;
import android.view.*;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.inputmethod.*;
import android.widget.*;
import java.io.*;
import java.nio.*;
import java.nio.charset.*;
import java.util.*;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;

public class Main extends Activity implements SurfaceHolder.Callback, Choreographer.FrameCallback {
    private static final java.util.regex.Pattern HEX_BYTE=java.util.regex.Pattern.compile("JAL:hex(?:[0-9A-F]{8})?");
    static { System.loadLibrary("jalium"); }
    static native long create(String path,byte[] glyphs);
    static byte[] systemGlyphs(){
        ByteBuffer bytes=ByteBuffer.allocate(2048+512*512).order(ByteOrder.LITTLE_ENDIAN);
        Bitmap sheet=Bitmap.createBitmap(512,512,Bitmap.Config.ALPHA_8);
        Canvas canvas=new Canvas(sheet);
        Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG|Paint.SUBPIXEL_TEXT_FLAG);
        paint.setHinting(Paint.HINTING_OFF);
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
    int pw,ph,w,h,availableHeight,contact=-1;
    boolean active,attached,scheduled,updating,started,retrying;
    FrameLayout root,overlay;
    boolean resuming;
    SurfaceView view;
    Services services;
    final SheetDocuments documents=new SheetDocuments(this);
    final ByteBuffer nodes=ByteBuffer.allocateDirect(262144+512*(32+36)).order(ByteOrder.LITTLE_ENDIAN);
    final Map<Integer,TextView> views=new HashMap<>();
    final android.util.SparseBooleanArray gridParents=new android.util.SparseBooleanArray();
    int keyModifiers;
    boolean exitTab;
    TextView pendingFocus;
    final Set<Integer> forwardedKeys=new HashSet<>();
    int presses,pressTool,pressDevice;
    long pressTime;
    float pressX,pressY;
    final ExecutorService io=Executors.newSingleThreadExecutor();
    int request,operation;
    byte[] payload;
    Runnable pending;
    static final String TAG="Jalium";
    static final Charset UTF8=StandardCharsets.UTF_8;
    int px(float amount){return Math.round(amount*pw/w);}
    int py(float amount){return Math.round(amount*ph/h);}
    // Android allocates integer view bounds. The transform maps that
    // allocation back to the exact floating-point scene rectangle.
    float fx(float units){return units*pw/w;}
    float fy(float units){return units*ph/h;}
    void position(View v,int x,int y,int width,int height){
        float l=fx(x),top=fy(y),wide=fx(width),high=fy(height);
        int ix=(int)Math.floor(l),iy=(int)Math.floor(top);
        int dx=Math.max(1,(int)Math.ceil(wide)),dy=Math.max(1,(int)Math.ceil(high));
        FrameLayout.LayoutParams old=(FrameLayout.LayoutParams)v.getLayoutParams();
        if(old.leftMargin!=ix||old.topMargin!=iy||old.width!=dx||old.height!=dy){
            FrameLayout.LayoutParams pos=new FrameLayout.LayoutParams(dx,dy);
            pos.leftMargin=ix;pos.topMargin=iy;v.setLayoutParams(pos);
        }
        v.setPivotX(0);v.setPivotY(0);
        v.setScaleX(wide/dx);v.setScaleY(high/dy);
        v.setTranslationX(l-ix);v.setTranslationY(top-iy);
    }
    static final class Port {
        final int role;
        final RectF visible=new RectF();
        int order,id,flags;
        boolean blocked,custom,cropped,sheet,cell,swipe,handle;
        Port(int role){this.role=role;}
    }
    static final class Cover {
        final RectF area=new RectF();
        int before;
        boolean shield;
    }
    final ArrayList<Cover> covers=new ArrayList<>();
    boolean acceptsTouch(View target,MotionEvent e){
        if(e.getActionMasked()!=MotionEvent.ACTION_DOWN)return true;
        Port port=(Port)target.getTag();
        float x=target.getX()+target.getScaleX()*e.getX(),y=target.getY()+target.getScaleY()*e.getY();
        if(port.blocked||!port.visible.contains(x,y))return false;
        for(Cover c:covers)if(port.order<c.before&&c.area.contains(x,y))return false;
        return true;
    }
    final class NativeLayer extends FrameLayout {
        NativeLayer(){super(Main.this);}
        @Override protected boolean drawChild(Canvas canvas,View child,long frameTime){
            if(!(child.getTag() instanceof Port))return super.drawChild(canvas,child,frameTime);
            Port port=(Port)child.getTag();
            if(!port.cropped&&covers.isEmpty())return super.drawChild(canvas,child,frameTime);
            int start=canvas.save();
            canvas.clipRect(port.visible);
            for(Cover c:covers)if(port.order<c.before)canvas.clipOutRect(c.area);
            boolean more=super.drawChild(canvas,child,frameTime);
            canvas.restoreToCount(start);
            return more;
        }
        // Buttons owned by the Android view hierarchy still need pointer
        // location and duration for magnetic feedback and pressure waves.
        @Override public boolean dispatchTouchEvent(MotionEvent e){
            boolean handled=super.dispatchTouchEvent(e);
            if(handled){
                int type=e.getActionMasked();
                if(type==MotionEvent.ACTION_DOWN){presses=0;observe(e,2);}
                if(type==MotionEvent.ACTION_MOVE)observe(e,1);
                if(type==MotionEvent.ACTION_UP){
                    observe(e,3);
                    leaveFinger(e,0);
                }
                if(type==MotionEvent.ACTION_CANCEL)observe(e,5);
            }
            return handled;
        }
        @Override public boolean dispatchHoverEvent(MotionEvent e){
            observe(e,e.getActionMasked()==MotionEvent.ACTION_HOVER_EXIT?4:1);
            return super.dispatchHoverEvent(e);
        }
        void observe(MotionEvent e,int phase){
            if(pw<=0||ph<=0)return;
            int x=(int)Math.max(0,Math.min(w,e.getX()*w/pw)),y=(int)Math.max(0,Math.min(h,e.getY()*h/ph));
            send(1,x,y,null,(phase<<16)|touchFlags(e,0));
        }
    }
    int flags(){
        boolean night=(getResources().getConfiguration().uiMode&48)==32;
        return 32|8192|32768|services.flags|(night?16:0)|(android.animation.ValueAnimator.areAnimatorsEnabled()?0:8);
    }
    @Override public void onCreate(Bundle saved){
        super.onCreate(saved);
        try{
            for(String file:getAssets().list("")){
                if(!file.endsWith(".spv"))continue;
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
        overlay=new NativeLayer();
        root.addView(overlay);
        services=new Services(this);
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
        w=Math.max(280,Math.round(pw/scale));
        availableHeight=Math.max(306,Math.round(ph/scale));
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
        if(services!=null)services.pause();
        active=false;stopClock();super.onPause();
    }
    @Override public void onDestroy(){
        active=false;stopClock();io.shutdown();
        documents.close();
        if(services!=null)services.close();
        if(ptr!=0){destroy(ptr);ptr=0;}
        super.onDestroy();
    }
    void drain(){
        if(services!=null)services.sync();
        if(active&&attached&&!resuming){
            if(pending!=null){Runnable next=pending;pending=null;next.run();}
            documents.resume();
        }
    }
    void stopClock(){
        Choreographer.getInstance().removeFrameCallback(this);
        scheduled=false;last=0;
    }
    @Override public void doFrame(long now){
        scheduled=false;
        if(!active||!attached)return;
        // Choreographer may initially deliver a timestamp just before the
        // request. Keep sub-millisecond time for the next display frame.
        long elapsed=(now-last)/1000000;
        if(elapsed<=0){
            scheduled=true;Choreographer.getInstance().postFrameCallback(this);
            return;
        }
        last+=elapsed*1000000;
        send(17,(int)Math.min(3600000,elapsed),0,null);
    }
    int touchFlags(MotionEvent e,int index){
        return e.getToolType(index)==MotionEvent.TOOL_TYPE_FINGER?64:0;
    }
    void leaveFinger(MotionEvent e,int index){
        // A finger has no hover state after release. Preserve hover for
        // a mouse or a stylus until the actual hover exit arrives.
        if(touchFlags(e,index)!=0)send(1,0,0,null,(4<<16)|64);
    }
    static int motionModifiers(MotionEvent e){
        int m=e.getMetaState();
        return ((m&KeyEvent.META_SHIFT_ON)!=0?1:0)|((m&KeyEvent.META_CTRL_ON)!=0?2:0)|
            ((m&KeyEvent.META_ALT_ON)!=0?4:0)|((m&KeyEvent.META_META_ON)!=0?8:0);
    }
    int pressFlags(MotionEvent e,int i,boolean down){
        int tool=e.getToolType(i);
        ViewConfiguration config=ViewConfiguration.get(this);
        float d=tool==MotionEvent.TOOL_TYPE_FINGER?config.getScaledDoubleTapSlop():config.getScaledTouchSlop();
        float dx=e.getX(i)-pressX,dy=e.getY(i)-pressY;
        boolean near=tool==pressTool&&e.getDeviceId()==pressDevice&&dx*dx+dy*dy<=d*d;
        if(!near)presses=0;
        if(!down)return 0;
        long time=e.getEventTime();
        presses=time>=pressTime&&time-pressTime<=ViewConfiguration.getDoubleTapTimeout()?presses%3+1:1;
        pressTool=tool;pressDevice=e.getDeviceId();pressTime=time;
        pressX=e.getX(i);pressY=e.getY(i);
        return (presses-1)<<21;
    }
    void cancel(){presses=0;if(contact>=0){contact=-1;send(13,0,0,null,64);}}
    boolean touch(View v,MotionEvent e){
        int type=e.getActionMasked();
        if(type==MotionEvent.ACTION_CANCEL){cancel();return true;}
        if(type==MotionEvent.ACTION_DOWN)contact=e.getPointerId(0);
        int i=e.findPointerIndex(contact);
        if(i<0||type==MotionEvent.ACTION_POINTER_DOWN||type==MotionEvent.ACTION_POINTER_UP&&e.getActionIndex()!=i)return true;
        boolean up=type==1||type==6;
        if(!views.isEmpty()||up){
            int event=views.isEmpty()?2:up?12:type==MotionEvent.ACTION_DOWN?11:16;
            int flags=touchFlags(e,i);
            if(event!=2)flags|=(motionModifiers(e)<<16)|pressFlags(e,i,event==11);
            send(event,Math.max(0,Math.min(w,(int)(e.getX(i)*w/pw))),
                Math.max(0,Math.min(h,(int)(e.getY(i)*h/ph))),null,flags);
        }
        if(Log.isLoggable(TAG,Log.DEBUG))Log.d(TAG,"input_ms="+(SystemClock.uptimeMillis()-e.getEventTime()));
        if(up){
            contact=-1;
            if(!views.isEmpty())leaveFinger(e,i);
        }
        return true;
    }
    float carryX,carryY;
    @Override public boolean dispatchGenericMotionEvent(MotionEvent e){
        if(e.getActionMasked()!=MotionEvent.ACTION_SCROLL||!e.isFromSource(InputDevice.SOURCE_CLASS_POINTER)||
           pw<=0||ph<=0)return super.dispatchGenericMotionEvent(e);
        ViewConfiguration config=ViewConfiguration.get(this);
        float x=e.getAxisValue(MotionEvent.AXIS_HSCROLL)*config.getScaledHorizontalScrollFactor()*w/pw;
        float y=-e.getAxisValue(MotionEvent.AXIS_VSCROLL)*config.getScaledVerticalScrollFactor()*h/ph;
        int modifiers=motionModifiers(e)&7;
        int[] origin=new int[2];overlay.getLocationOnScreen(origin);
        int column=(int)Math.max(0,Math.min(w-1,(e.getRawX()-origin[0])*w/pw));
        carryX+=x;carryY+=y;
        int dx=(int)carryX,dy=(int)carryY;
        carryX-=dx;carryY-=dy;
        if(dx!=0||dy!=0)send(14,dx,dy,null,((column+1)<<16)|(modifiers<<13));
        return true;
    }
    static int windowKey(int key){
        switch(key){
            case KeyEvent.KEYCODE_DPAD_LEFT:return 37;
            case KeyEvent.KEYCODE_DPAD_UP:return 38;
            case KeyEvent.KEYCODE_DPAD_RIGHT:return 39;
            case KeyEvent.KEYCODE_DPAD_DOWN:return 40;
            case KeyEvent.KEYCODE_PAGE_UP:return 33;
            case KeyEvent.KEYCODE_PAGE_DOWN:return 34;
            case KeyEvent.KEYCODE_MOVE_END:return 35;
            case KeyEvent.KEYCODE_MOVE_HOME:return 36;
            case KeyEvent.KEYCODE_ESCAPE:return 27;
            case KeyEvent.KEYCODE_F2:return 113;
            case KeyEvent.KEYCODE_F5:return 116;
            case KeyEvent.KEYCODE_F10:return 121;
            case KeyEvent.KEYCODE_MENU:return 93;
            case KeyEvent.KEYCODE_SPACE:return 32;
            case KeyEvent.KEYCODE_PLUS:case KeyEvent.KEYCODE_EQUALS:case KeyEvent.KEYCODE_NUMPAD_ADD:return 187;
            case KeyEvent.KEYCODE_MINUS:case KeyEvent.KEYCODE_NUMPAD_SUBTRACT:return 189;
            case KeyEvent.KEYCODE_0:case KeyEvent.KEYCODE_NUMPAD_0:return 48;
            case KeyEvent.KEYCODE_TAB:return 9;
            case KeyEvent.KEYCODE_FORWARD_DEL:return 46;
            case KeyEvent.KEYCODE_ENTER:case KeyEvent.KEYCODE_NUMPAD_ENTER:return 13;
            default:return key>=KeyEvent.KEYCODE_A&&key<=KeyEvent.KEYCODE_Z?65+key-KeyEvent.KEYCODE_A:0;
        }
    }
    boolean commandKey(View focus,KeyEvent e,int modifiers){
        Port port=(Port)focus.getTag();
        if(port==null||port.blocked||!focus.isEnabled()||!focus.isShown())return false;
        boolean field=focus instanceof EditText;
        if(field&&BaseInputConnection.getComposingSpanStart(((EditText)focus).getText())>=0)return false;
        int code=windowKey(e.getKeyCode());
        boolean shortcut=(modifiers&6)==2&&code>=65&&code<=90;
        if(port.sheet&&shortcut&&(code=='C'||code=='V'||code=='X')){
            if(e.getRepeatCount()==0)documents.choose(code!='V',port.id,code=='X'?"cut":"clipboard");
            return true;
        }
        if((port.sheet||port.cell)&&code==9&&(modifiers&14)==0){
            if(field)commit((EditText)focus,port.id);
            send(10,code,modifiers,null);
            return !exitTab;
        }
        if(port.sheet&&(modifiers&14)==0){
            int ch=e.getUnicodeChar();
            if(ch>32&&Character.isValidCodePoint(ch)&&!Character.isISOControl(ch)){
                send(7,port.id,0,new String(Character.toChars(ch)).getBytes(UTF8));
                return true;
            }
        }
        // Drawn handles pass touches to the canvas and are not clickable
        // views. Keep the hardware activation path available to them.
        if(port.handle&&!port.sheet&&!port.swipe&&(code==13||code==32)&&(modifiers&14)==0){
            if(e.getRepeatCount()==0)send(6,port.id,modifiers,null);
            return true;
        }
        boolean number=field&&(port.flags&2)!=0;
        boolean step=field&&(port.flags&34)!=0&&(code==38||code==40)||
            number&&(code==33||code==34||((modifiers&10)!=0&&(code==35||code==36)));
        boolean menu=(port.sheet||port.swipe)&&(code==93||code==121&&(modifiers&1)!=0);
        boolean zoom=port.handle&&(port.flags&144)==0&&(modifiers&14)==0&&(code==187||code==189||code==48);
        boolean browse=code>=33&&code<=40||code==113||menu||zoom||
            port.sheet&&(code==13||code==32||code==46||code==116);
        if(code==27||field&&code==13||step||!field&&(browse||shortcut)){
            if(field&&code!=27)commit((EditText)focus,port.id);
            send(10,code,modifiers,null);
            return true;
        }
        return false;
    }
    @Override public boolean dispatchKeyEvent(KeyEvent e){
        int key=e.getKeyCode();
        int modifiers=(e.isShiftPressed()?1:0)|(e.isCtrlPressed()?2:0)|(e.isAltPressed()?4:0)|(e.isMetaPressed()?8:0);
        // Focus may move while handling the down, especially on Enter or Tab.
        // Its matching up must not activate a newly focused control.
        if(e.getAction()==KeyEvent.ACTION_UP&&forwardedKeys.remove(key))return true;
        View focus=getCurrentFocus();
        if(e.getAction()==KeyEvent.ACTION_DOWN){
            if(e.getRepeatCount()==0)forwardedKeys.remove(key);
            if(focus!=null&&focus.getParent()==overlay&&commandKey(focus,e,modifiers)){
                forwardedKeys.add(key);
                return true;
            }
        }
        keyModifiers=modifiers;
        try{return super.dispatchKeyEvent(e);}finally{keyModifiers=0;}
    }
    void send(int kind,int x,int y,byte[] data){send(kind,x,y,data,0);}
    void send(int kind,int x,int y,byte[] data,int extra){
        if(!active||!attached||updating||ptr==0)return;
        updating=true;
        try{
            long start=System.nanoTime();
            int mode=kind==14?flags()&8191:flags();
            int result=frame(ptr,kind,w,availableHeight,x,y,mode|extra,pw,ph,data,nodes);
            if(result==-2&&!retrying){
                retrying=true;
                try{surface(ptr,view.getHolder().getSurface());result=frame(ptr,15,w,availableHeight,0,0,flags(),pw,ph,null,nodes);}
                finally{retrying=false;}
            }
            if(result<0){fatal("帧提交失败 "+result);return;}
            h=(result&2048)!=0?480:availableHeight;
            started=true;
            if(kind==18){if(Log.isLoggable(TAG,Log.DEBUG))Log.d(TAG,"suspended");return;}
            exitTab=(result&8192)!=0;
            update(result&1023);
            if((result&1024)!=0&&((flags()&8)==0||(result&4096)!=0)){
                if(!scheduled){
                    if(last==0)last=System.nanoTime();
                    scheduled=true;Choreographer.getInstance().postFrameCallback(this);
                }
            }else stopClock();
            if(Log.isLoggable(TAG,Log.DEBUG))Log.d(TAG,"frame "+kind+" "+pw+"x"+ph+" us="+((System.nanoTime()-start)/1000));
        }catch(Exception e){fatal(e.toString());}
        finally{updating=false;}
    }
    String bytes(int n){
        byte[] b=new byte[n];nodes.get(b);return new String(b,UTF8);
    }
    // Labels retain their plain accessibility name. Convert JAL1 byte offsets
    // to the UTF-16 ranges used by Android, including surrogate pairs.
    static CharSequence codeText(String name,String value,int bytes){
        if(value.length()!=100+bytes||!value.startsWith("JAL1"))return name;
        int[] colors=new int[16];
        for(int i=0;i<96;i++){
            char c=value.charAt(4+i);
            int d=c>='0'&&c<='9'?c-'0':c>='A'&&c<='F'?c-'A'+10:-1;
            if(d<0)return name;
            colors[i/6]=16*colors[i/6]+d;
        }
        SpannableString line=new SpannableString(name);
        int pos=100,start=0;
        for(int i=0;i<name.length();){
            int cp=name.codePointAt(i);
            int style=value.charAt(pos)-'A';
            if(style<0||style>=16)return name;
            int n=cp<128?1:cp<2048?2:cp<65536?3:4;
            for(int k=1;k<n;k++)if(value.charAt(pos+k)!=value.charAt(pos))return name;
            pos+=n;
            i+=Character.charCount(cp);
            if(i==name.length()||value.charAt(pos)-'A'!=style){
                line.setSpan(new ForegroundColorSpan(0xff000000|colors[style]),start,i,Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
                start=i;
            }
        }
        return line;
    }
    void update(int count){
        nodes.rewind();
        int countCovers=nodes.getInt();
        boolean repaint=countCovers!=0||!covers.isEmpty();
        while(covers.size()>countCovers)covers.remove(covers.size()-1);
        for(int i=0;i<countCovers;i++){
            if(i==covers.size())covers.add(new Cover());
            Cover c=covers.get(i);
            c.before=nodes.getInt();
            int x=nodes.getInt(),y=nodes.getInt();
            c.area.set(fx(x),fy(y),fx(x+nodes.getInt()),fy(y+nodes.getInt()));
            c.shield=nodes.getInt()!=0;
        }
        if(repaint)overlay.invalidate();
        HashSet<Integer> live=new HashSet<>();
        gridParents.clear();
        TextView requestedFocus=null;
        view.setClickable(count==0);
        services.begin();
        for(int j=0;j<count;j++){
            int x=nodes.getInt(),y=nodes.getInt(),width=nodes.getInt(),height=nodes.getInt();
            int id=nodes.getInt(),parent=nodes.getInt(),role=nodes.getInt(),f=nodes.getInt(),font=nodes.getInt(),ink=nodes.getInt();
            int n=nodes.getInt(),m=nodes.getInt(),offset=nodes.getInt(),scale=nodes.getInt();
            int options=nodes.getInt(),hintLength=nodes.getInt();
            String name=bytes(n),value=bytes(m);
            boolean wave=(options&65536)!=0;
            options&=65535;
            int horizontal=0,vertical=0,caret=0,selection=0,hintInk=0,clipX=0,clipY=0;
            String hint="";
            if(options!=0){
                horizontal=nodes.getInt();vertical=nodes.getInt();caret=nodes.getInt();
                selection=nodes.getInt();hintInk=nodes.getInt();clipX=nodes.getInt();clipY=nodes.getInt();
                hint=bytes(hintLength);
            }
            if(role==1&&(f&56)==16)gridParents.put(id,true);
            if(role==1||role==13)continue;
            live.add(id);
            TextView t=views.get(id);
            if(t!=null&&((Port)t.getTag()).role!=role){overlay.removeView(t);views.remove(id);t=null;}
            if(t==null){
                t=make(role,id);t.setTag(new Port(role));views.put(id,t);overlay.addView(t);
            }
            Port port=(Port)t.getTag();
            boolean handle=role==3&&(f&40)==32&&name.equals(" ");
            port.id=id;port.flags=f;port.handle=handle;
            port.sheet=handle&&(f&144)==128;
            port.swipe=handle&&(f&144)==16;
            port.cell=role==5&&gridParents.get(parent);
            if(role==3&&t.isFocusableInTouchMode()!=handle)t.setFocusableInTouchMode(handle);
            port.order=j;port.blocked=false;port.custom=options!=0;
            float l=fx(x+(clipX&65535)),top=fy(y+(clipY&65535)),r=fx(x+width-(clipX>>>16)),b=fy(y+height-(clipY>>>16));
            boolean cropped=(clipX|clipY)!=0||role==2&&scale<0;
            if(port.cropped!=cropped||cropped&&(l!=port.visible.left||top!=port.visible.top||
               r!=port.visible.right||b!=port.visible.bottom))overlay.invalidate();
            port.cropped=cropped;port.visible.set(l,top,r,b);
            for(Cover c:covers)if(j<c.before&&c.shield&&RectF.intersects(port.visible,c.area)){
                port.blocked=true;break;
            }
            if(role==2&&scale<0){
                x-=offset&65535;y-=offset>>>16;width=scale&65535;height=(scale>>>16)&32767;
                scale=0;offset=0;
            }
            position(t,x,y,width,height);
            if(!port.blocked&&(f&69)==4&&(role==3||role==4||role==5||role>=9))requestedFocus=t;
            if(t instanceof CaptionButton)((CaptionButton)t).motion.set(t,offset,scale,wave);
            if(t instanceof CaptionLabel)((CaptionLabel)t).motion.set(t,offset,scale,wave);
            boolean cell=role==2&&value.length()==12&&value.startsWith("JAL:cell");
            int align=cell?value.charAt(9)-'A':4;
            if(role==2){
                boolean wrap=cell&&((value.charAt(8)-'A')&4)!=0;
                if(t.getMaxLines()==1&&wrap||t.getMaxLines()!=1&&!wrap)t.setSingleLine(!wrap);
                t.setEllipsize(android.text.TextUtils.TruncateAt.END);
            }
            t.setTextSize(TypedValue.COMPLEX_UNIT_PX,(float)font*pw/w);
            t.setTextColor(cell&&value.charAt(8)>='I'?Color.TRANSPARENT:ink);
            boolean hex=role==10&&HEX_BYTE.matcher(value).matches();
            boolean mono=hex||role==2&&(f&128)!=0||role==5&&(options&512)!=0;
            t.setTypeface(mono?Typeface.MONOSPACE:Typeface.DEFAULT, ((f&16)!=0?Typeface.BOLD:0)|(role==2&&(f&32)!=0?Typeface.ITALIC:0));
            int gravityY=(align>>2)==2?Gravity.BOTTOM:(align>>2)==0?Gravity.TOP:Gravity.CENTER_VERTICAL;
            t.setGravity(gravityY|((f&8)!=0?Gravity.CENTER_HORIZONTAL:(align&3)==2?Gravity.END:Gravity.START));
            t.setSelected(role!=5&&(f&2)!=0);t.setEnabled((f&1)==0&&!port.blocked);
            if(port.blocked&&t.hasFocus())t.clearFocus();
            t.setVisibility((f&64)!=0?View.INVISIBLE:View.VISIBLE);
            boolean choiceMark=role==3&&(f&136)==128&&(value.equals("JAL:radio")||value.equals("JAL:check")||value.equals("JAL:mixed"));
            String description=hex&&value.length()==15?"0x"+value.substring(7)+" · "+name:
                role==3&&!choiceMark&&!value.isEmpty()&&!"JAL:busy".equals(value)?value:name;
            if(t instanceof CaptionButton){
                CaptionButton button=(CaptionButton)t;
                button.describe(role==3&&(f&40)==32&&name.equals(" ")?value:null,choiceMark?value:null);
                if(button.range!=null)description=button.range[0];
                else if(choiceMark&&name.equals(" "))description="切换选中状态";
            }
            if(!TextUtils.equals(description,t.getContentDescription()))t.setContentDescription(description);
            if(role==8||role>=16)services.add(t,id,parent,role,f,name,value);
            if(role==14||role==15)t.setOnClickListener(v->choose(role,id,f,value));
            if(role==4)t.setPadding(0,0,px(52),0);
            if(role==11)t.setPadding((f&128)!=0?px(22):0,0,0,0);
            if(role==10)t.setPadding((f&32)!=0?px(12):0,0,0,0);
            if(role==3)t.setClickable(!port.blocked&&!handle);
            if(role==3)t.setPadding((f&32)!=0?px(choiceMark?32:(f&8)!=0?26:42):0,0,choiceMark&&(f&32)==0?px(32):0,0);
            if(role==5){
                boolean secret=(f&128)!=0;
                int mode=secret?android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD:
                    (f&2)!=0?android.text.InputType.TYPE_CLASS_NUMBER|android.text.InputType.TYPE_NUMBER_FLAG_SIGNED|
                        android.text.InputType.TYPE_NUMBER_FLAG_DECIMAL:android.text.InputType.TYPE_CLASS_TEXT;
                NativeField edit=(NativeField)t;
                edit.style(f,mode,options,horizontal,vertical,caret,selection,hintInk,hint);
                edit.setSelectAllOnFocus((f&34)==34);
                // A clock or pointer frame can reach us after the TextWatcher
                // and before its queued change. Do not put the previous model
                // value back over unreported input or a composing sequence.
                boolean idle=edit.locked||!t.hasFocus()||!t.isEnabled();
                if(idle)edit.inputPending=false;
                if((idle||(!edit.inputPending&&(secret||(f&2)!=0)&&
                    BaseInputConnection.getComposingSpanStart(edit.getText())<0))&&!TextUtils.equals(t.getText(),value)){
                    int tail=t.length()-Math.max(0,edit.getSelectionEnd());
                    t.setText(value);
                    if(secret||(f&2)!=0)edit.setSelection(Math.max(0,value.length()-tail));
                }
            }else if(mono)t.setText(codeText(name,value,n));
            else if(role!=8&&(t.getText() instanceof Spanned||!t.getText().toString().equals(name)))t.setText(name);
        }
        for(int id:new ArrayList<>(views.keySet()))if(!live.contains(id))overlay.removeView(views.remove(id));
        services.sync();
        final TextView target=requestedFocus;
        if(target!=null&&pendingFocus!=target){
            pendingFocus=target;
            target.post(()->{
                if(pendingFocus!=target)return;
                pendingFocus=null;
                if(target.getParent()==overlay&&target.isEnabled()&&target.isShown()&&!target.hasFocus())target.requestFocus();
            });
        }
    }
    // Transform only the ink, never the native view or touch target.
    final class Caption {
        int shift,scale;
        RadialGradient brush;
        final Matrix local=new Matrix();
        void set(TextView v,int delta,int size,boolean wave){
            if(shift!=delta||scale!=size){shift=delta;scale=size;v.invalidate();}
            if(!wave){
                if(brush!=null){brush=null;v.getPaint().setShader(null);v.invalidate();}
                return;
            }
            float x=nodes.getFloat(),y=nodes.getFloat(),front=nodes.getFloat(),unit=nodes.getFloat();
            int[] colors={nodes.getInt(),nodes.getInt(),nodes.getInt(),nodes.getInt()};
            int band=nodes.getInt();
            float[] stops={front-64,front-64+(band&255),front-64+(band>>>8),front+40};
            // Clip the inner stops to radius zero, preserving the color
            // at the point of contact while the wave is still small.
            int first=0;
            while(stops[first+1]<=0)first++;
            if(stops[first]<0){
                float t=-stops[first]/(stops[first+1]-stops[first]);
                int a=colors[first],b=colors[first+1];
                colors[first]=Color.rgb(Math.round(Color.red(a)*(1-t)+Color.red(b)*t),
                    Math.round(Color.green(a)*(1-t)+Color.green(b)*t),
                    Math.round(Color.blue(a)*(1-t)+Color.blue(b)*t));
            }
            stops[first]=0;
            for(int i=first+1;i<4;i++)stops[i]/=front+40;
            brush=new RadialGradient(x,y,(front+40)*unit,Arrays.copyOfRange(colors,first,4),
                Arrays.copyOfRange(stops,first,4),Shader.TileMode.CLAMP);
            v.invalidate();
        }
        int save(Canvas canvas,TextView v){
            int start=canvas.save();
            float dx=0,dy=0,sx=1,sy=1;
            if(scale!=0){
                dx=fx(((shift&65535)-8000)*.001f);dy=fy(((shift>>>16)-8000)*.001f);
                sx=(scale&65535)*.001f;sy=(scale>>>16)*.001f;
                canvas.translate(dx,dy);
                canvas.scale(sx,sy,v.getWidth()*.5f,v.getHeight()*.5f);
            }
            if(brush!=null){
                local.setTranslate(-v.getX(),-v.getY());
                local.postScale(1/v.getScaleX(),1/v.getScaleY());
                local.postTranslate(-dx,-dy);
                local.postScale(1/sx,1/sy,v.getWidth()*.5f,v.getHeight()*.5f);
                local.postTranslate(-v.getCompoundPaddingLeft(),-v.getTotalPaddingTop());
                brush.setLocalMatrix(local);
                v.getPaint().setShader(brush);
            }
            return start;
        }
    }
    final class NativeField extends EditText {
        final int id;
        final int baseHighlight;
        final android.content.res.ColorStateList baseHint;
        final android.graphics.drawable.Drawable baseCursor;
        int keyboardMode,caretColor,caretSize;
        boolean locked,inputPending,flushPosted;
        final Runnable flush=this::flushEdit;
        void flushEdit(){
            flushPosted=false;
            if(inputPending)commit(this,id);
        }
        void queueEdit(){
            inputPending=true;
            if(!flushPosted)flushPosted=post(flush);
        }
        NativeField(int id){
            super(Main.this);
            baseCursor=Build.VERSION.SDK_INT>=29?getTextCursorDrawable():null;
            this.id=id;baseHighlight=getHighlightColor();baseHint=getHintTextColors();
        }
        void style(int flags,int mode,int options,int horizontal,int vertical,int caret,int selection,int hintInk,String hint){
            boolean custom=options!=0,readOnly=(options&256)!=0||(flags&18)==18;
            if(keyboardMode!=mode||locked!=readOnly){
                keyboardMode=mode;locked=readOnly;
                int start=getSelectionStart(),end=getSelectionEnd();
                if(locked){
                    setKeyListener(null);setTextIsSelectable(true);setShowSoftInputOnFocus(false);
                }else{
                    setTextIsSelectable(false);
                    // A numeric keyboard is a hint. The model validates
                    // expressions, localized digits, units and pasted text.
                    if((mode&InputType.TYPE_MASK_CLASS)==InputType.TYPE_CLASS_NUMBER){
                        setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
                        setRawInputType(mode);
                    }else setInputType(mode);
                    setShowSoftInputOnFocus(true);
                }
                setSingleLine(true);setFocusable(true);setFocusableInTouchMode(true);
                if(start>=0&&end>=0)setSelection(Math.min(start,length()),Math.min(end,length()));
            }
            setPadding(px(custom?horizontal&65535:10),py(vertical&65535),
                       px(custom?horizontal>>>16:10),py(vertical>>>16));
            if(!TextUtils.equals(getHint(),hint))setHint(hint);
            if(custom)setHintTextColor(hintInk);else setHintTextColor(baseHint);
            setHighlightColor(custom?selection:baseHighlight);
            int thickness=custom?Math.max(1,px(options&255)):0;
            if(Build.VERSION.SDK_INT>=29&&(caretColor!=caret||caretSize!=thickness)){
                caretColor=caret;caretSize=thickness;
                if(custom){
                    GradientDrawable cursor=new GradientDrawable();
                    cursor.setSize(thickness,-1);cursor.setColor(caret);
                    setTextCursorDrawable(cursor);
                }else setTextCursorDrawable(baseCursor);
            }
        }
        @Override public boolean dispatchTouchEvent(MotionEvent e){
            return acceptsTouch(this,e)&&super.dispatchTouchEvent(e);
        }
        @Override public InputConnection onCreateInputConnection(EditorInfo info){
            if(locked)return null;
            InputConnection base=super.onCreateInputConnection(info);
            if(base==null)return null;
            return new InputConnectionWrapper(base,false){
                @Override public boolean finishComposingText(){
                    boolean ok=super.finishComposingText();
                    if(ok&&inputPending)queueEdit();
                    return ok;
                }
            };
        }
    }
    final class CaptionButton extends Button {
        final Caption motion=new Caption();
        String source,choice;
        String[] range;
        float min,max,now;
        CaptionButton(){super(Main.this);}
        @Override public boolean dispatchTouchEvent(MotionEvent e){
            return acceptsTouch(this,e)&&super.dispatchTouchEvent(e);
        }
        void describe(String data,String mark){
            choice=mark;
            if(Objects.equals(data,source))return;
            source=data;range=null;
            if(data==null||data.indexOf('\t')<1)return;
            String[] fields=data.split("\\t",-1);
            if(fields.length!=5&&fields.length!=6)return;
            boolean scroll=fields[4].equals("X")||fields[4].equals("Y");
            if(!scroll&&(fields.length!=5||!fields[4].equals("H")&&!fields[4].equals("V")))return;
            try{
                min=Float.parseFloat(fields[1]);max=Float.parseFloat(fields[2]);now=Float.parseFloat(fields[3]);
                if(Float.isFinite(min)&&Float.isFinite(max)&&min<=now&&now<=max)range=fields;
            }catch(NumberFormatException ignored){return;}
            if(range!=null&&isAttachedToWindow())
                sendAccessibilityEvent(android.view.accessibility.AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED);
        }
        @Override public void onInitializeAccessibilityNodeInfo(AccessibilityNodeInfo info){
            super.onInitializeAccessibilityNodeInfo(info);
            Port port=(Port)getTag();
            if(port!=null&&port.role==4){
                info.setClassName("android.widget.Switch");
                info.setCheckable(true);info.setChecked(isSelected());
            }
            if(choice!=null){
                info.setClassName(choice.equals("JAL:radio")?"android.widget.RadioButton":"android.widget.CheckBox");
                info.setCheckable(true);info.setChecked(isSelected());
                if(Build.VERSION.SDK_INT>=30&&choice.equals("JAL:mixed"))info.setStateDescription("部分选中");
            }
            if(range==null)return;
            info.setClassName(range[4].equals("Y")?"android.widget.ScrollView":
                range[4].equals("X")?"android.widget.HorizontalScrollView":"android.widget.SeekBar");
            info.setRangeInfo(AccessibilityNodeInfo.RangeInfo.obtain(AccessibilityNodeInfo.RangeInfo.RANGE_TYPE_FLOAT,min,max,now));
            if(Build.VERSION.SDK_INT>=30)info.setStateDescription(range[3]);
            info.setScrollable(min<max);
            if(isEnabled()&&now<max)info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_FORWARD);
            if(isEnabled()&&now>min)info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_BACKWARD);
        }
        @Override public boolean performAccessibilityAction(int action,Bundle args){
            boolean forward=action==AccessibilityNodeInfo.ACTION_SCROLL_FORWARD;
            if(range==null||!forward&&action!=AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD)
                return super.performAccessibilityAction(action,args);
            if(!isEnabled()||!isShown()||(forward?now>=max:now<=min))return false;
            if(!hasFocus()&&!requestFocusFromTouch())return false;
            boolean down=range[4].equals("Y");
            send(10,down?(forward?40:38):(forward?39:37),0,null);
            return true;
        }
        @Override protected void onDraw(Canvas canvas){
            int start=motion.save(canvas,this);
            super.onDraw(canvas);canvas.restoreToCount(start);
        }
    }
    final class CaptionLabel extends TextView {
        final Caption motion=new Caption();
        CaptionLabel(){super(Main.this);}
        @Override protected void onDraw(Canvas canvas){
            int start=motion.save(canvas,this);
            super.onDraw(canvas);canvas.restoreToCount(start);
        }
    }
    final View.AccessibilityDelegate boundsDelegate=new View.AccessibilityDelegate(){
        @Override public void onInitializeAccessibilityNodeInfo(View v,AccessibilityNodeInfo info){
            super.onInitializeAccessibilityNodeInfo(v,info);
            Port port=(Port)v.getTag();
            if(port==null||!port.cropped)return;
            int[] origin=new int[2];overlay.getLocationOnScreen(origin);
            Rect bounds=new Rect();
            port.visible.roundOut(bounds);bounds.offset(origin[0],origin[1]);
            info.setBoundsInScreen(bounds);
        }
    };
    TextView make(int role,int id){
        boolean action=role==3||role==4||role>=9;
        TextView t=role==5?new NativeField(id):action?new CaptionButton():new CaptionLabel();
        t.setAccessibilityDelegate(boundsDelegate);
        t.getPaint().setSubpixelText(true);t.getPaint().setHinting(Paint.HINTING_OFF);
        t.setBackground(null);t.setSingleLine();t.setAllCaps(false);t.setIncludeFontPadding(false);
        t.setMinHeight(0);t.setMinWidth(0);t.setMinimumWidth(0);t.setMinimumHeight(0);
        t.setPadding(role==5?px(10):0,0,0,0);
        if(role==7)t.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        if(role==6&&Build.VERSION.SDK_INT>=28)t.setAccessibilityHeading(true);
        if(role==5){
            EditText field=(EditText)t;
            field.setOnEditorActionListener((v,actionId,event)->{
                if(event!=null||actionId!=EditorInfo.IME_ACTION_DONE&&actionId!=EditorInfo.IME_ACTION_GO&&
                   actionId!=EditorInfo.IME_ACTION_SEARCH&&actionId!=EditorInfo.IME_ACTION_SEND)return false;
                commit(field,id);send(10,13,0,null);
                return true;
            });
            field.addTextChangedListener(new TextWatcher(){
                public void beforeTextChanged(CharSequence s,int start,int count,int after){}
                public void onTextChanged(CharSequence s,int start,int before,int count){}
                public void afterTextChanged(Editable s){if(!updating)((NativeField)field).queueEdit();}
            });
        }
        if(action)t.setOnClickListener(v->{if(getCurrentFocus() instanceof EditText)getCurrentFocus().clearFocus();send(6,id,keyModifiers,null);});
        if(action||role==5)t.setOnFocusChangeListener((v,focus)->{
            GradientDrawable border=new GradientDrawable();border.setCornerRadius(px(12));
            border.setStroke(px(2),0xff338db7);
            Port port=(Port)v.getTag();
            v.setBackground(focus&&!(role==5&&port!=null&&port.custom)?border:null);
            if(!focus&&role==5&&!updating)commit((EditText)v,id,true);
            send(focus?8:9,id,0,null);
        });
        return t;
    }
    void commit(EditText field,int id){commit(field,id,false);}
    void commit(EditText field,int id,boolean leaving){
        // Enter, Tab or blur can follow a delivered change. Replaying the
        // formatted text would turn a navigation key into a second edit.
        NativeField input=(NativeField)field;
        if(views.get(id)!=field||input.locked||!input.inputPending||(!leaving&&!field.hasFocus()))return;
        Editable s=field.getText();
        if(!leaving&&BaseInputConnection.getComposingSpanStart(s)>=0)return;
        input.inputPending=false;
        byte[] data=s.toString().getBytes(UTF8);
        if(data.length>4096||s.toString().contains("\0")){if(!leaving){field.clearFocus();return;}send(1,0,0,null);toast("题字过长或格式不支持");return;}
        int tail=(field.getInputType()&android.text.InputType.TYPE_MASK_VARIATION)==android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD?
            1+Math.max(0,field.length()-field.getSelectionEnd()):0;
        send(7,id,tail,data);
    }

    void toast(String s){Toast.makeText(this,s,Toast.LENGTH_SHORT).show();}
    void choose(int role,int id,int flags,String value){
        if(operation!=0||documents.busy())return;
        if(getCurrentFocus() instanceof EditText)getCurrentFocus().clearFocus();
        if((flags&128)!=0){documents.choose(role==15,id,value);return;}
        request=id;operation=role;payload=value.getBytes(UTF8);
        Intent intent=new Intent(role==14?Intent.ACTION_OPEN_DOCUMENT:Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE).setType("text/plain");
        if(role==15)intent.putExtra(Intent.EXTRA_TITLE,"Jalium.txt");
        try{startActivityForResult(intent,101);}
        catch(Exception e){finishFile(2,null);}
    }
    @Override protected void onActivityResult(int code,int result,Intent data){
        super.onActivityResult(code,result,data);
        if(code==Services.PICK){services.picked(result,data);return;}
        if(code==SheetDocuments.PICK){documents.picked(result,data);return;}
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
    @Override public void onRequestPermissionsResult(int code,String[] keys,int[] results){
        super.onRequestPermissionsResult(code,keys,results);
        if(services!=null)services.permission(code,results);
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
