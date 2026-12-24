package org.jalium.preview;

import android.app.*;
import android.content.*;
import android.database.Cursor;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.*;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import android.text.*;
import android.text.method.ScrollingMovementMethod;
import android.util.AtomicFile;
import android.util.Base64;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.io.*;
import java.nio.ByteBuffer;
import java.util.*;
import org.json.*;
import static java.nio.charset.StandardCharsets.UTF_8;

// The WebView never displays project content. Its only document is the bundled
// worker launcher. All editing, document access and export stay in Android.
public final class Editor extends Activity {
    static final int INK=0xffe0eaf3, MINT=0xff79e8b4, RAIL=0xff17212b, CANVAS=0xff11181f;
    static final int OPEN=10, EXPORT=11, SIGN=12;
    static final String[] TARGETS={"wasm32","windows-x64","windows-arm64","macos-arm64","macos-x64","linux-arm64","linux-x64","android-universal","android-arm64","android-x64","ios-arm64"};
    JSONObject files;
    String project, active, target=TARGETS[0], diagnostic, suffix;
    void buildMenu() {
        new AlertDialog.Builder(this).setTitle("编译目标").setItems(TARGETS,(d,i)->{
            String platform=TARGETS[i];
            if (platform.equals("ios-arm64")) {
                new AlertDialog.Builder(this).setTitle("iOS 离线工程")
                    .setMessage("导出源码、资源和锁定依赖，交给相同版本的 Mac SDK 编译与签名。")
                    .setNegativeButton("取消",null).setPositiveButton("生成工程",(dialog,j)->{
                        target="ios-arm64/jalios";start("build");
                    }).show();
                return;
            }
            if (platform.startsWith("android-")) {
                new AlertDialog.Builder(this).setTitle(platform).setItems(
                    new String[]{"APK · 安装与升级","AAB · 商店发布"},(dialog,j)->{
                        target=platform+(j==0?"/apk":"/aab");
                        invalidateImage();
                        new AlertDialog.Builder(this).setTitle("签名 Android 应用")
                            .setMessage("选择含 RSA 私钥和证书的 PEM。仅用于此次本地签名。升级请使用原密钥并递增 build。")
                            .setNegativeButton("取消",null).setPositiveButton("选择 PEM",(prompt,k)->
                                startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*")
                                    .addCategory(Intent.CATEGORY_OPENABLE),SIGN)).show();
                    }).show();
                return;
            }
            String[] formats=platform.equals("wasm32") ? new String[]{"","html","site","pwa"} :
                platform.startsWith("windows") ? new String[]{"","exe","msi","msix","zip"} :
                platform.startsWith("linux") ? new String[]{"","appimage","tar.gz","deb","rpm"} :
                new String[]{"","zip","dmg","pkg"};
            String[] labels=formats.clone();
            labels[0]="编译程序";
            for (int j=1;j<labels.length;j++) labels[j]=formats[j].equals("html")?"离线 HTML":
                formats[j].equals("site")?"静态网站":formats[j].equals("pwa")?"PWA":
                formats[j].equals("zip")?"便携应用 ZIP":formats[j].toUpperCase(Locale.ROOT);
            new AlertDialog.Builder(this).setTitle(platform).setItems(labels,(dialog,j)->{
                target=platform+(j==0?"":"/"+formats[j]);start("build");
            }).show();
        }).show();
    }
    int line, serial;
    boolean editing, ready, busy, changed;
    byte[] image;
    WebView engine;
    EditText code;
    TextView output, title, status, run, export, build, check, jump;
    LinearLayout tabs;
    AtomicFile store;
    SharedPreferences copies;
    String copyID;
    final Handler main=new Handler(Looper.getMainLooper());
    final Runnable timeout=()->{ if (busy) { cancel(); show("任务超时，已停止"); } };
    int dp(int n) { return Math.round(n*getResources().getDisplayMetrics().density); }
    LinearLayout row(LinearLayout parent) {
        LinearLayout bar=new LinearLayout(this);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBackgroundColor(RAIL);
        parent.addView(bar,-1,dp(50));
        return bar;
    }
    TextView label(String s,int size) {
        TextView v=new TextView(this);
        v.setText(s); v.setTextSize(size); v.setTextColor(INK);
        v.setGravity(Gravity.CENTER_VERTICAL);
        v.setPadding(dp(12),0,dp(12),0);
        return v;
    }
    TextView action(LinearLayout bar,String s,Runnable fn) {
        Button b=new Button(this);
        b.setAllCaps(false); b.setText(s); b.setTextColor(INK); b.setTextSize(15);
        b.setPadding(dp(8),0,dp(8),0); b.setMinWidth(dp(54)); b.setMinimumWidth(dp(54));
        b.setBackgroundResource(android.R.drawable.list_selector_background);
        b.setOnClickListener(v->fn.run());
        bar.addView(b,-2,dp(48));
        return b;
    }
    void show(String s) { output.setText(s); output.scrollTo(0,0); jump.setVisibility(View.GONE); }
    void alert(Exception e) { show("操作失败\n"+e.getMessage()); }
    void dirty(boolean value) { changed=value; status.setText(value?"未保存":"本机副本"); }
    void controls(boolean on) {
        busy=on;
        run.setText(on?"停止":"运行");
        run.setTextColor(CANVAS);
        run.setBackgroundColor(on?0xffffaaa5:MINT);
        build.setEnabled(!on); check.setEnabled(!on);
        if (!on) main.removeCallbacks(timeout);
    }
    void invalidateImage() { image=null; export.setEnabled(false); export.setAlpha(0.55f); }
    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        copies=getSharedPreferences("workspaces",MODE_PRIVATE);
        chooseCopy(copies.getString("last",UUID.randomUUID().toString()));
        LinearLayout root=new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL); root.setBackgroundColor(CANVAS);
        root.setOnApplyWindowInsetsListener((v,insets)->{
            v.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),
                insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());
            return insets;
        });
        LinearLayout header=row(root);
        TextView brand=label("Jalium SDK",18); brand.setTypeface(Typeface.DEFAULT_BOLD);
        header.addView(brand,new LinearLayout.LayoutParams(0,-1,1));
        action(header,"打开",this::open);
        action(header,"保存",this::save);
        export=action(header,"导出",this::export);
        LinearLayout meta=row(root);
        title=action(meta,"",this::projects);
        title.setSingleLine(); title.setEllipsize(TextUtils.TruncateAt.MIDDLE);
        title.setTextColor(MINT); title.setGravity(Gravity.START|Gravity.CENTER_VERTICAL);
        title.setLayoutParams(new LinearLayout.LayoutParams(0,-1,1));
        status=label("",13); meta.addView(status,-2,-1);
        HorizontalScrollView strip=new HorizontalScrollView(this);
        tabs=new LinearLayout(this); strip.addView(tabs); root.addView(strip,-1,dp(48));
        code=new EditText(this); code.setGravity(Gravity.TOP|Gravity.START);
        code.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_FLAG_MULTI_LINE|InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        code.setTypeface(Typeface.MONOSPACE); code.setTextSize(16); code.setTextColor(INK);
        code.setLineSpacing(dp(5),1); code.setPadding(dp(12),dp(8),dp(12),dp(8));
        code.setHorizontallyScrolling(true); code.setContentDescription("Jalium 源码");
        code.setBackgroundColor(CANVAS); code.setSaveEnabled(false);
        root.addView(code,new LinearLayout.LayoutParams(-1,0,3));
        code.addTextChangedListener(new TextWatcher() {
            public void beforeTextChanged(CharSequence s,int a,int b,int c) {}
            public void onTextChanged(CharSequence s,int a,int b,int c) {}
            public void afterTextChanged(Editable s) {
                if (editing) {
                    cancel(); invalidateImage(); dirty(true);
                    if (diagnostic!=null) {diagnostic=null;show("已修改，请重新检查");}
                    try { files.put(active,s.toString()); } catch (Exception e) { alert(e); }
                }
            }
        });
        LinearLayout bar=row(root);
        check=action(bar,"检查",()->start("check"));
        build=action(bar,"编译",this::buildMenu);
        jump=action(bar,"定位",this::jump);
        bar.addView(new View(this),new LinearLayout.LayoutParams(0,1,1));
        run=action(bar,"运行",()->{if (busy) cancel();else start("run");});
        run.setLayoutParams(new LinearLayout.LayoutParams(dp(90),dp(48)));
        output=label("",15); output.setTextColor(MINT); output.setTypeface(Typeface.MONOSPACE);
        output.setPadding(dp(12),dp(10),dp(12),dp(8)); output.setGravity(Gravity.TOP);
        output.setMovementMethod(new ScrollingMovementMethod());
        output.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        root.addView(output,new LinearLayout.LayoutParams(-1,0,1));
        setContentView(root);
        controls(false); invalidateImage();
        try {
            if (copies.contains("last")) restore();
            else example();
        } catch(Exception e) { try { example(); } catch(Exception ignored) {} alert(e); }
        engine=new WebView(this);
        WebSettings prefs=engine.getSettings();
        prefs.setAllowFileAccess(false); prefs.setAllowContentAccess(false);
        prefs.setBlockNetworkLoads(true); prefs.setJavaScriptEnabled(true);
        // Stream the bundled compiler off the UI thread. Passing the whole HTML
        // string to WebView would make several full-size copies during startup.
        final String engineUrl="https://sdk.invalid/engine.html";
        engine.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r) {return true;}
            @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r) {
                if (r.isForMainFrame() && engineUrl.equals(r.getUrl().toString())) {
                    try {
                        return new WebResourceResponse("text/html","utf-8",getAssets().open("engine.html"));
                    } catch(IOException e) {main.post(()->alert(e));}
                }
                return new WebResourceResponse("text/plain","utf-8",null);
            }
        });
        engine.addJavascriptInterface(new Object() {
            @JavascriptInterface public void result(String s) { main.post(()->receive(s)); }
        },"Jalium");
        engine.loadUrl(engineUrl);
    }
    void chooseCopy(String id) {
        copyID=id;
        store=new AtomicFile(new File(getFilesDir(),id+".json"));
    }
    void example() throws Exception {
        JSONObject demo=new JSONObject();
        for (String name:new String[]{"Geometry.jalproj","src/main.jal","src/area.jal"})
            demo.put(name,new String(bytes(getAssets().open("Geometry/"+name),1<<20),UTF_8));
        load(demo,"Geometry.jalproj","src/main.jal",false);
    }
    void select(String path) {
        editing=false; active=path;
        code.setText(files.optString(path));
        code.setContentDescription("源码 "+path);
        code.setSelection(0); code.scrollTo(0,0);
        for (int i=0;i<tabs.getChildCount();i++) {
            TextView t=(TextView)tabs.getChildAt(i);
            boolean selected=path.equals(t.getText().toString());
            t.setSelected(selected); t.setTextColor(selected?MINT:INK);
            if (selected) tabs.post(()->((HorizontalScrollView)tabs.getParent()).scrollTo(t.getLeft(),0));
        }
        editing=true;
    }
    void load(JSONObject tree,String manifest,String file,boolean imported) throws Exception {
        ArrayList<String> paths=new ArrayList<>();
        tree.keys().forEachRemaining(paths::add);
        Collections.sort(paths);
        if (manifest==null) for (String path:paths) if (path.endsWith(".jalproj")) {manifest=path;break;}
        if (manifest==null || !tree.has(manifest)) throw new IOException("请选择包含 .jalproj 的目录");
        cancel(); invalidateImage();
        files=tree; project=manifest;
        title.setText(project+"  ▾");
        tabs.removeAllViews();
        String prefix=project.substring(0,project.lastIndexOf('/')+1);
        for (String path:paths) {
            if (!path.endsWith(".jal") && !path.endsWith(".jalproj")) continue;
            action(tabs,path,()->select(path));
            if (file==null && path.startsWith(prefix) && (path.endsWith("/main.jal") || path.equals("main.jal"))) file=path;
        }
        select(file==null?manifest:file);
        dirty(imported); show("就绪 · 本机预览");
    }
    void projects() {
        ArrayList<String> paths=new ArrayList<>();
        files.keys().forEachRemaining(s->{if (s.endsWith(".jalproj")) paths.add(s);});
        Collections.sort(paths);
        int current=paths.size();
        List<String> ids=new ArrayList<>();
        for (String key:copies.getAll().keySet()) {
            if (key.equals("last") || key.equals(copyID)) continue;
            ids.add(key); paths.add("本机 · "+copies.getString(key,""));
        }
        new AlertDialog.Builder(this).setTitle("工程与已保存的副本").setItems(paths.toArray(new String[0]),(d,i)->{
            if (i>=current) {
                confirmSwitch(()->{
                    String old=copyID;
                    try {chooseCopy(ids.get(i-current));restore();}
                    catch(Exception e) {chooseCopy(old);alert(e);}
                });
            } else try { load(files,paths.get(i),null,true); } catch(Exception e) { alert(e); }
        }).show();
    }
    void jump() {
        select(diagnostic);
        String s=code.getText().toString();
        int start=0;
        for (int i=1;i<line;i++) { int at=s.indexOf('\n',start); if (at<0) break; start=at+1; }
        int end=s.indexOf('\n',start);
        code.requestFocus(); code.setSelection(start,end<0?s.length():end);
    }
    JSONObject snapshot() throws JSONException {
        return new JSONObject().put("project",project).put("active",active).put("files",files);
    }
    void save() {
        FileOutputStream stream=null;
        try {
            stream=store.startWrite();
            stream.write(snapshot().toString().getBytes(UTF_8));
            store.finishWrite(stream);
            stream=null;
            String label=project+" · "+java.text.DateFormat.getDateTimeInstance().format(new Date());
            if (!copies.edit().putString(copyID,label).putString("last",copyID).commit())
                throw new IOException("无法保存工程索引，请检查本机存储空间");
            dirty(false); show("已保存到本机");
        } catch(Exception e) { if (stream!=null) store.failWrite(stream); alert(e); }
    }
    void restore() throws Exception {
        JSONObject o=new JSONObject(new String(store.readFully(),UTF_8));
        load(o.getJSONObject("files"),o.getString("project"),o.getString("active"),false);
    }
    void open() {
        confirmSwitch(()->startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE),OPEN));
    }
    void confirmSwitch(Runnable choose) {
        if (!changed) choose.run();
        else new AlertDialog.Builder(this).setMessage("放弃未保存的修改并打开其他工程？")
            .setNegativeButton("取消",null).setPositiveButton("继续",(d,i)->choose.run()).show();
    }
    static byte[] bytes(InputStream source,int limit) throws IOException {
        try (InputStream input=source; ByteArrayOutputStream result=new ByteArrayOutputStream()) {
            if (input==null) throw new IOException("文件访问权限已失效");
            byte[] buf=new byte[8192];
            for (int n;(n=input.read(buf))!=-1;) {
                if (n+result.size()>limit) throw new IOException("工程超过 16 MiB");
                result.write(buf,0,n);
            }
            return result.toByteArray();
        }
    }
    class Import {
        final JSONObject tree=new JSONObject();
        final Set<String> visited=new HashSet<>();
        int remaining=16<<20;
        void read(Uri root,String folder,String prefix,int depth) throws Exception {
            if (depth>40 || !visited.add(folder) || visited.size()>2048) throw new IOException("目录循环或层级过多");
            Uri dir=DocumentsContract.buildChildDocumentsUriUsingTree(root,folder);
            try (Cursor c=getContentResolver().query(dir,new String[]{Document.COLUMN_DOCUMENT_ID,
                Document.COLUMN_DISPLAY_NAME,Document.COLUMN_MIME_TYPE},null,null,null)) {
                if (c==null) throw new IOException("无法读取所选目录");
                while (c.moveToNext()) {
                    String id=c.getString(0), name=c.getString(1);
                    if (name.startsWith(".") || name.equals("bin") || name.equals("obj")) continue;
                    if (name.contains("/") || name.contains("\\") || tree.has(prefix+name)) throw new IOException("文件名冲突");
                    if (Document.MIME_TYPE_DIR.equals(c.getString(2))) {read(root,id,prefix+name+"/",depth+1);continue;}
                    if (!name.matches(".*\\.(jal|jalproj|jalpkg|jal\\.lock|png|jpg|jpeg|svg|txt|json|bin)")) continue;
                    if (tree.length()>=1024) throw new IOException("工程文件数超过 1024");
                    byte[] data=bytes(getContentResolver().openInputStream(DocumentsContract.buildDocumentUriUsingTree(root,id)),remaining);
                    remaining-=data.length;
                    tree.put(prefix+name,!name.matches(".*\\.(jal|jalproj|jal\\.lock)")?Base64.encodeToString(data,Base64.NO_WRAP):
                        UTF_8.newDecoder().decode(ByteBuffer.wrap(data)).toString());
                }
            }
        }
    }
    void export() {
        if (image==null) return;
        String name=new File(project).getName().replace(".jalproj","")+"-"+target.split("/")[0]+
            (suffix!=null?"."+suffix:target.equals("wasm32")?".wasm":target.startsWith("windows")?".exe":"");
        startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).setType("application/octet-stream")
            .addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_TITLE,name),EXPORT);
    }
    @Override protected void onActivityResult(int request,int result,Intent data) {
        super.onActivityResult(request,result,data);
        if (result!=RESULT_OK || data==null || data.getData()==null) return;
        Uri uri=data.getData();
        if (request==SIGN) {
            try {
                byte[] key=bytes(getContentResolver().openInputStream(uri),65536);
                start("build",new String(key,UTF_8));
                Arrays.fill(key,(byte)0);
            } catch(Exception e) { show("无法读取签名 PEM，请选择不超过 64 KiB 的本地文件"); }
        } else if (request==OPEN) {
            show("正在读取…");
            code.setEnabled(false);
            new Thread(()->{
                try {
                    Import imp=new Import();
                    imp.read(uri,DocumentsContract.getTreeDocumentId(uri),"",0);
                    main.post(()->{try {load(imp.tree,null,null,true);chooseCopy(UUID.randomUUID().toString());} catch(Exception e){alert(e);}});
                } catch(Exception e) {main.post(()->alert(e));}
                finally {main.post(()->code.setEnabled(true));}
            }).start();
        } else if (request==EXPORT && image!=null) {
            try (OutputStream out=getContentResolver().openOutputStream(uri,"wt")) {
                if (out==null) throw new IOException("没有写入权限");
                out.write(image); show("已导出 "+target);
            } catch(Exception e) { alert(e); }
        }
    }
    void preview(byte[] data) {
        // Separate WebView. No editor bridge, project snapshot or file access.
        Dialog window=new Dialog(this,android.R.style.Theme_Material_NoActionBar);
        LinearLayout root=new LinearLayout(this); root.setOrientation(LinearLayout.VERTICAL);
        root.setOnApplyWindowInsetsListener((v,insets)->{
            v.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),
                insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());
            return insets;
        });
        LinearLayout header=row(root);
        action(header,"返回编辑器",window::dismiss);
        WebView view=new WebView(this);
        WebSettings prefs=view.getSettings();
        prefs.setAllowFileAccess(false);prefs.setAllowContentAccess(false);
        prefs.setBlockNetworkLoads(true);prefs.setJavaScriptEnabled(true);
        view.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r) {return true;}
        });
        root.addView(view,new LinearLayout.LayoutParams(-1,0,1));
        window.setContentView(root);
        window.setOnDismissListener(d->{root.removeView(view);view.destroy();run.requestFocus();});
        window.show();
        view.loadDataWithBaseURL("https://preview.invalid/",new String(data,UTF_8),"text/html","utf-8",null);
    }
    void start(String action) {start(action,"");}
    void start(String action,String pem) {
        if (!ready) {show("编译器尚未就绪，请稍后重试");return;}
        invalidateImage(); controls(true); show("正在编译…");
        try {
            byte[] bytes=new JSONObject().put("id",++serial).put("snapshot",snapshot()).put("target",target)
                .put("action",action).put("pem",pem).toString().getBytes(UTF_8);
            engine.evaluateJavascript("startJob('"+Base64.encodeToString(bytes,Base64.NO_WRAP)+"')",null);
            main.postDelayed(timeout,43000);
        } catch(Exception e) {controls(false);alert(e);}
    }
    void cancel() {
        if (!busy) return;
        ++serial;
        engine.evaluateJavascript("stopJob()",null);
        controls(false); show("已停止");
    }
    void receive(String message) {
        if (isDestroyed()) return;
        try {
            JSONObject event=new JSONObject(message); String type=event.getString("type");
            if (type.equals("ready")) {ready=true;return;}
            if (event.optInt("id")!=serial || !busy) return;
            if (type.equals("running")) {show("正在运行…");return;}
            controls(false);
            if (type.equals("error")) {
                show(event.getString("message"));
                diagnostic=event.optString("path"); line=event.optInt("line");
                if (files.has(diagnostic) && line>0) jump.setVisibility(View.VISIBLE);
            } else if (event.has("image")) {
                suffix=event.isNull("suffix")?null:event.getString("suffix");
                image=Base64.decode(event.getString("image"),Base64.DEFAULT);
                if (event.optBoolean("preview")) {
                    preview(image); invalidateImage(); show("离线预览");return;
                }
                export.setEnabled(true); export.setAlpha(1); show("编译成功 · "+target+" · "+image.length+" 字节");
            } else if (event.has("output")) show("退出码 "+event.optInt("status")+"\n"+event.getString("output"));
            else show("检查通过");
        } catch(Exception e) {controls(false);alert(e);}
    }
    @Override protected void onStop() {cancel();super.onStop();}
    @Override protected void onDestroy() {
        main.removeCallbacksAndMessages(null);
        if (engine!=null) {engine.removeJavascriptInterface("Jalium");engine.destroy();}
        super.onDestroy();
    }
}
