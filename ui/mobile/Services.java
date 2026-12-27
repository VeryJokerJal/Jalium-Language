package org.jalium.mobile;

import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.content.res.AssetFileDescriptor;
import android.graphics.*;
import android.hardware.camera2.*;
import android.hardware.display.DisplayManager;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.*;
import android.util.Size;
import android.view.*;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.*;
import java.util.*;
import java.util.regex.*;

// The JAL application owns layout, captions and state. Only actual button
// activation may open a picker, request permission or start a provider.
final class Services {
    static final int PICK=102, GRANT=103;
    static final int CAMERA=16, MEDIA=17, NOTIFY=18, DOCUMENT=19, PLAY=21, STOP=22;
    static final int PLAYING=1, PAUSED=2, ENDED=3, STOPPED=4, OPENED=5, CANCELLED=7,
        DENIED=8, FAILED=9, UNSUPPORTED=10, WAITING=11;
    static final String CAMERA_PERMISSION="android.permission.CAMERA";
    static final String NOTIFICATION_PERMISSION="android.permission.POST_NOTIFICATIONS";
    static final class Node {
        final int id,parent,role,flags;
        final String name,value;
        final TextView view;
        Node(TextView v,int i,int p,int r,int f,String n,String s){
            view=v;id=i;parent=p;role=r;flags=f;name=n;value=s;
        }
    }
    final Main activity;
    final Map<Integer,Node> nodes=new HashMap<>();
    final Map<Integer,Session> live=new HashMap<>();
    final Handler handler=new Handler(Looper.getMainLooper());
    final int flags;
    Session granting,picking;
    Services(Main a){
        activity=a;
        int available=256;
        PackageManager pm=a.getPackageManager();
        if(pm.hasSystemFeature(PackageManager.FEATURE_WEBVIEW))available|=1024;
        try{
            String[] keys=pm.getPackageInfo(a.getPackageName(),PackageManager.GET_PERMISSIONS).requestedPermissions;
            if(keys!=null)for(String key:keys){
                if(CAMERA_PERMISSION.equals(key)&&pm.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY))available|=128;
                if(NOTIFICATION_PERMISSION.equals(key))available|=512;
            }
        }catch(PackageManager.NameNotFoundException ignored){}
        flags=available;
    }
    void begin(){nodes.clear();}
    void add(TextView view,int id,int parent,int role,int f,String name,String value){
        Node n=new Node(view,id,parent,role,f,name,value);
        nodes.put(id,n);
        if(role>=16)view.setOnClickListener(v->activate(nodes.get(id)));
    }
    void sync(){
        if(live.isEmpty())return;
        for(Session s:new ArrayList<>(live.values())){
            if(!s.present()){s.release();continue;}
            s.layout();
            if(s.pending!=null&&activity.active&&activity.attached&&!activity.resuming){
                Runnable action=s.pending;s.pending=null;
                handler.post(()->{if(s.current())s.defer(action);});
            }
        }
    }
    void pause(){
        for(Session s:new ArrayList<>(live.values())){
            if(s.key.role==CAMERA&&s!=granting)s.finish(STOPPED);
            else if(s.player!=null&&s.ready&&s.player.isPlaying()){
                s.player.pause();
                s.status(PAUSED);
            }
        }
    }
    void close(){
        for(Session s:new ArrayList<>(live.values()))s.release();
        granting=picking=null;nodes.clear();
    }
    void activate(Node n){
        if(n==null||(n.flags&65)!=0||!activity.active||!activity.attached)return;
        if(activity.getCurrentFocus() instanceof EditText)activity.getCurrentFocus().clearFocus();
        if(n.role==PLAY||n.role==STOP){
            Session s=live.get(n.id-(n.role==PLAY?2:3));
            if(s==null||s.key.role!=MEDIA||s.key.parent!=n.parent||!s.current())return;
            if(n.role==STOP){s.finish(STOPPED);return;}
            if(!s.ready)return;
            try{
                if(s.player.isPlaying()){s.player.pause();s.status(PAUSED);}
                else{s.player.start();s.status(PLAYING);}
            }catch(IllegalStateException e){s.finish(FAILED);}
            return;
        }
        Session old=live.get(n.id);
        if(old!=null){
            if(n.role==CAMERA){old.finish(STOPPED);return;}
            old.release();
        }
        Session s=new Session(n);
        if(!s.present())return;
        live.put(n.id,s);
        try{
            if(n.role==DOCUMENT&&(flags&1024)!=0){s.document();return;}
            if(n.role==MEDIA){
                if(picking!=null){s.finish(CANCELLED);return;}
                Intent intent=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("*/*").putExtra(Intent.EXTRA_LOCAL_ONLY,true)
                    .putExtra(Intent.EXTRA_MIME_TYPES,new String[]{"video/*","audio/*"});
                picking=s;
                activity.startActivityForResult(intent,PICK);
                s.status(WAITING);
                return;
            }
            String key;
            if(n.role==CAMERA&&(flags&128)!=0)key=CAMERA_PERMISSION;
            else if(n.role==NOTIFY&&(flags&512)!=0)key=Build.VERSION.SDK_INT>=33?NOTIFICATION_PERMISSION:null;
            else{s.finish(UNSUPPORTED);return;}
            if(key!=null&&activity.checkSelfPermission(key)!=PackageManager.PERMISSION_GRANTED){
                if(granting!=null){s.finish(CANCELLED);return;}
                granting=s;
                activity.requestPermissions(new String[]{key},GRANT);
                s.status(WAITING);
            }else s.granted();
        }catch(RuntimeException e){
            if(granting==s)granting=null;
            if(picking==s)picking=null;
            s.finish(FAILED);
        }
    }
    void permission(int code,int[] results){
        if(code!=GRANT||granting==null)return;
        Session s=granting;granting=null;
        if(s.current())s.defer(()->{
            if(results.length==0)s.finish(CANCELLED);
            else if(results[0]!=PackageManager.PERMISSION_GRANTED)s.finish(DENIED);
            else s.granted();
        });
    }
    void picked(int result,Intent data){
        Session s=picking;picking=null;
        if(s==null||!s.current())return;
        Uri uri=data==null?null:data.getData();
        s.defer(()->{
            if(result!=Activity.RESULT_OK||uri==null)s.finish(CANCELLED);
            else if(!ContentResolver.SCHEME_CONTENT.equals(uri.getScheme()))s.finish(UNSUPPORTED);
            else s.play(uri);
        });
    }
    final class Session implements DisplayManager.DisplayListener {
        final Node key;
        Runnable pending;
        View child;
        TextureView texture;
        Surface surface;
        CameraDevice camera;
        CameraCaptureSession capture;
        MediaPlayer player;
        int width,height;
        boolean ready,notified,observing;
        Session(Node n){key=n;}
        boolean present(){
            Node n=nodes.get(key.id),target=nodes.get(key.id+1);
            return n!=null&&n.role==key.role&&n.parent==key.parent&&
                (n.role!=DOCUMENT||n.value.equals(key.value))&&
                (n.role==NOTIFY||target!=null&&target.role==8&&target.parent==n.parent);
        }
        boolean current(){return live.get(key.id)==this&&present();}
        void defer(Runnable action){
            if(!current())return;
            if(!activity.active||!activity.attached||activity.resuming){pending=action;return;}
            if(activity.updating){handler.post(()->defer(action));return;}
            action.run();
        }
        void status(int result){defer(()->activity.send(22,key.id,result,null));}
        void finish(int result){
            if(!current())return;
            release();
            // Suspension releases the device synchronously. Its terminal
            // result belongs to the same control only, on the next resume.
            if(!activity.active||!activity.attached||activity.updating||activity.resuming){
                live.put(key.id,this);
                defer(()->finish(result));return;
            }
            activity.send(22,key.id,result,null);
        }
        void layout(){
            if(child==null||!current())return;
            Node target=nodes.get(key.id+1);
            FrameLayout.LayoutParams box=(FrameLayout.LayoutParams)target.view.getLayoutParams();
            FrameLayout.LayoutParams pos=new FrameLayout.LayoutParams(box);
            int step=activity.px(2);
            pos.leftMargin+=step;pos.topMargin+=step;
            pos.width=Math.max(1,pos.width-step*2);pos.height=Math.max(1,pos.height-step*2);
            FrameLayout.LayoutParams prev=(FrameLayout.LayoutParams)child.getLayoutParams();
            if(prev==null||pos.width!=prev.width||pos.height!=prev.height||pos.leftMargin!=prev.leftMargin||pos.topMargin!=prev.topMargin)
                child.setLayoutParams(pos);
            child.setVisibility(((nodes.get(key.id).flags|target.flags)&65)==0?View.VISIBLE:View.INVISIBLE);
        }
        void attach(View v){
            child=v;
            TextView target=nodes.get(key.id+1).view;
            activity.overlay.addView(v,activity.overlay.indexOfChild(target)+1);
            v.setContentDescription(target.getContentDescription());
            v.setOutlineProvider(new ViewOutlineProvider(){
                @Override public void getOutline(View view,Outline o){o.setRoundRect(0,0,view.getWidth(),view.getHeight(),activity.px(8));}
            });
            v.setClipToOutline(true);
            layout();
        }
        void release(){
            if(!live.remove(key.id,this))return;
            pending=null;ready=false;
            if(observing){activity.getSystemService(DisplayManager.class).unregisterDisplayListener(this);observing=false;}
            if(capture!=null){capture.close();capture=null;}
            if(camera!=null){camera.close();camera=null;}
            if(player!=null){player.release();player=null;}
            if(surface!=null){surface.release();surface=null;}
            if(child!=null){
                activity.overlay.removeView(child);
                if(child instanceof WebView)((WebView)child).destroy();
                child=null;texture=null;
            }
            if(notified){activity.getSystemService(NotificationManager.class).cancel(key.id);notified=false;}
        }
        void granted(){
            if(!current())return;
            try{
                if(key.role==CAMERA){
                    status(WAITING);
                    if(current())video();
                }else{
                    NotificationManager manager=activity.getSystemService(NotificationManager.class);
                    if(!manager.areNotificationsEnabled()){finish(DENIED);return;}
                    String id="jalium-local";
                    manager.createNotificationChannel(new NotificationChannel(id,"本地消息",NotificationManager.IMPORTANCE_DEFAULT));
                    if(manager.getNotificationChannel(id).getImportance()==NotificationManager.IMPORTANCE_NONE){finish(DENIED);return;}
                    Notification notification=new Notification.Builder(activity,id)
                        .setSmallIcon(android.R.drawable.ic_dialog_info).setLocalOnly(true)
                        .setContentTitle(key.name).setContentText(key.value).setTimeoutAfter(30000).build();
                    manager.notify(key.id,notification);notified=true;status(OPENED);
                }
            }catch(SecurityException e){finish(DENIED);}
             catch(RuntimeException e){finish(FAILED);}
        }
        void document(){
            WebView page=new WebView(activity);
            WebSettings config=page.getSettings();
            config.setJavaScriptEnabled(false);
            config.setAllowFileAccess(false);
            config.setAllowContentAccess(false);
            config.setBlockNetworkLoads(true);
            config.setBlockNetworkImage(true);
            config.setDomStorageEnabled(false);
            config.setCacheMode(WebSettings.LOAD_NO_CACHE);
            page.setWebViewClient(new WebViewClient(){
                @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest req){return true;}
                @Override public void onPageFinished(WebView view,String url){if(current()&&view==child)status(OPENED);}
            });
            attach(page);
            page.loadDataWithBaseURL(null,localHtml(key.value),"text/html","UTF-8",null);
        }
        @Override public void onDisplayAdded(int id){}
        @Override public void onDisplayRemoved(int id){}
        @Override public void onDisplayChanged(int id){if(current())transform();}
        void transform(){
            if(texture==null||width<=0||height<=0)return;
            int w=texture.getWidth(),h=texture.getHeight();
            if(w==0||h==0)return;
            // TextureView already applies the camera sensor rotation.
            // Compensate only for the display (including a 180 degree turn).
            Display display=texture.getDisplay();
            int angle=key.role==CAMERA&&display!=null?-90*display.getRotation():0;
            boolean swap=angle%180!=0;
            float fit=Math.min((float)w/(swap?height:width),(float)h/(swap?width:height));
            Matrix m=new Matrix();
            m.setScale(fit*width/w,fit*height/h,w/2f,h/2f);
            m.postRotate(angle,w/2f,h/2f);
            texture.setTransform(m);
        }
        void video(){
            texture=new TextureView(activity);
            texture.setOpaque(false);
            texture.setSurfaceTextureListener(new TextureView.SurfaceTextureListener(){
                @Override public void onSurfaceTextureAvailable(SurfaceTexture st,int w,int h){
                    if(!current())return;
                    if(key.role==CAMERA)openCamera(st);
                    else if(player!=null){surface=new Surface(st);player.setSurface(surface);transform();}
                }
                @Override public void onSurfaceTextureSizeChanged(SurfaceTexture st,int w,int h){transform();}
                @Override public boolean onSurfaceTextureDestroyed(SurfaceTexture st){
                    if(current()){
                        if(key.role==CAMERA)finish(STOPPED);
                        else if(player!=null){player.setSurface(null);if(surface!=null){surface.release();surface=null;}}
                    }
                    return true;
                }
                @Override public void onSurfaceTextureUpdated(SurfaceTexture st){}
            });
            attach(texture);
        }
        void play(Uri uri){
            if(!current())return;
            try{
                player=new MediaPlayer();
                player.setOnPreparedListener(mp->{
                    if(!current()||mp!=player)return;
                    ready=true;width=mp.getVideoWidth();height=mp.getVideoHeight();
                    transform();
                    if(activity.active){mp.start();status(PLAYING);}
                    else status(PAUSED);
                });
                player.setOnVideoSizeChangedListener((mp,w,h)->{if(current()&&mp==player){width=w;height=h;transform();}});
                player.setOnErrorListener((mp,what,extra)->{if(mp==player)finish(FAILED);return true;});
                player.setOnCompletionListener(mp->{if(mp==player)status(ENDED);});
                video();
                // Use the selected content descriptor only. A provider
                // cannot cause MediaPlayer to open an arbitrary URL.
                activity.io.execute(()->{
                    try{
                        ContentResolver resolver=activity.getContentResolver();
                        String mime=resolver.getType(uri);
                        if(mime==null||!(mime.startsWith("audio/")||mime.startsWith("video/"))){
                            handler.post(()->finish(UNSUPPORTED));return;
                        }
                        AssetFileDescriptor file=resolver.openAssetFileDescriptor(uri,"r");
                        handler.post(()->{
                            try(AssetFileDescriptor fd=file){
                                if(!current()||player==null)return;
                                if(fd==null){finish(FAILED);return;}
                                player.setDataSource(fd);
                                player.prepareAsync();
                            }catch(Exception e){finish(FAILED);}
                        });
                    }catch(Exception e){handler.post(()->finish(FAILED));}
                });
            }catch(RuntimeException e){finish(FAILED);}
        }
        void openCamera(SurfaceTexture st){
            if(!current())return;
            if(!activity.active){finish(STOPPED);return;}
            try{
                CameraManager manager=activity.getSystemService(CameraManager.class);
                String[] devices=manager.getCameraIdList();
                if(devices.length==0){finish(UNSUPPORTED);return;}
                String id=devices[0];
                for(String entry:devices){
                    CameraCharacteristics info=manager.getCameraCharacteristics(entry);
                    if(Integer.valueOf(CameraCharacteristics.LENS_FACING_BACK).equals(info.get(CameraCharacteristics.LENS_FACING))){
                        id=entry;break;
                    }
                }
                CameraCharacteristics info=manager.getCameraCharacteristics(id);
                Size[] sizes=info.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP).getOutputSizes(SurfaceTexture.class);
                if(sizes==null||sizes.length==0){finish(UNSUPPORTED);return;}
                Size best=sizes[0];
                for(Size size:sizes)if(Math.abs(960-size.getWidth())<Math.abs(960-best.getWidth()))best=size;
                boolean swap=info.get(CameraCharacteristics.SENSOR_ORIENTATION)%180!=0;
                width=swap?best.getHeight():best.getWidth();
                height=swap?best.getWidth():best.getHeight();
                st.setDefaultBufferSize(best.getWidth(),best.getHeight());
                activity.getSystemService(DisplayManager.class).registerDisplayListener(this,handler);
                observing=true;transform();
                surface=new Surface(st);
                manager.openCamera(id,new CameraDevice.StateCallback(){
                    @Override public void onOpened(CameraDevice device){
                        if(!current()||!activity.active){device.close();return;}
                        camera=device;
                        try{
                            CaptureRequest.Builder request=device.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW);
                            request.addTarget(surface);
                            device.createCaptureSession(Collections.singletonList(surface),new CameraCaptureSession.StateCallback(){
                                @Override public void onConfigured(CameraCaptureSession session){
                                    if(!current()||device!=camera||!activity.active){session.close();return;}
                                    capture=session;
                                    try{session.setRepeatingRequest(request.build(),null,handler);status(PLAYING);}
                                    catch(Exception e){finish(FAILED);}
                                }
                                @Override public void onConfigureFailed(CameraCaptureSession session){session.close();finish(FAILED);}
                            },handler);
                        }catch(Exception e){finish(FAILED);}
                    }
                    @Override public void onDisconnected(CameraDevice device){device.close();finish(STOPPED);}
                    @Override public void onError(CameraDevice device,int error){device.close();finish(FAILED);}
                },handler);
            }catch(SecurityException e){finish(DENIED);}
             catch(Exception e){finish(FAILED);}
        }
    }
    // Rebuild a small set of local tags without attributes or active content.
    static final Pattern TAG=Pattern.compile("<(/?)([a-zA-Z][a-zA-Z0-9]*)\\b[^<>]*>");
    static final Set<String> SAFE=new HashSet<>(Arrays.asList(
        "p div strong em b i u s code pre br h1 h2 h3 h4 ul ol li hr blockquote table thead tbody tr td th".split(" ")));
    static String localHtml(String source){
        StringBuilder html=new StringBuilder("<!doctype html><meta charset=utf-8><meta name=viewport content=\"width=device-width,initial-scale=1\">"+
            "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'\">"+
            "<style>:root{color-scheme:light dark}body{font:15px/1.6 sans-serif;margin:14px;overflow-wrap:anywhere}"+
            "h1,h2,h3,p{margin:0 0 .6em}pre{white-space:pre-wrap}blockquote{border-left:3px solid #26876f;margin:.5em 0;padding-left:12px}</style>");
        Matcher m=TAG.matcher(source);
        int at=0;
        while(m.find()){
            html.append(source.substring(at,m.start()).replace("<","&lt;").replace(">","&gt;"));
            String name=m.group(2).toLowerCase(Locale.ROOT);
            if(SAFE.contains(name))html.append('<').append(m.group(1)).append(name).append('>');
            at=m.end();
        }
        return html.append(source.substring(at).replace("<","&lt;").replace(">","&gt;")).toString();
    }
}
