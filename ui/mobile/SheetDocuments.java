package org.jalium.mobile;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.util.Locale;

// A gesture on a live file control authorizes one picker or clipboard action.
// Keep the selected URI in this activity. A scene sees only a direction,
// format, offset and bounded block. Never transfer an Android path or URI.
final class SheetDocuments {
    static final int PICK=104;
    static final int LIMIT=16*1024*1024,CLIP=5,CUT=6,ANY=7;
    static final String[] MIME={"","text/csv","text/tab-separated-values","application/json",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"};
    static final String[] KINDS={"","csv","tsv","json","xlsx","clipboard","cut","sheet"};
    final Main main;
    final byte[] block=new byte[4096];
    int id,kind,offset;
    boolean writing;
    Uri uri;
    byte[] input;
    ByteArrayOutputStream output;
    Runnable deferred;

    SheetDocuments(Main activity){main=activity;}
    private static native int exchange(long ptr,int w,int h,int pw,int flags,int code,int offset,
        boolean writing,boolean last,byte[] bytes,int count);
    boolean busy(){return id!=0;}
    void close(){id=kind=offset=0;uri=null;input=null;output=null;deferred=null;writing=false;}
    void resume(){
        if(main.active&&main.attached&&!main.resuming&&main.ptr!=0&&deferred!=null){
            Runnable task=deferred;deferred=null;task.run();
        }
    }
    void ready(Runnable task){
        main.runOnUiThread(()->{
            if(!busy()||main.ptr==0)return;
            deferred=task;
            resume();
        });
    }
    void finish(int status){
        int request=id;
        close();
        // A successful open was already delivered by the final input block.
        if(status>=0)main.send(21,request,status,null);
        else main.send(1,0,0,null);
    }
    void choose(boolean save,int control,String format){
        if(busy())return;
        for(int i=1;i<KINDS.length;i++)if(KINDS[i].equals(format))kind=i;
        if(kind==0||kind==CUT&&!save||kind==ANY&&save){kind=0;main.send(21,control,65,null);return;}
        id=control;writing=save;
        try{
            if(kind==CLIP||kind==CUT){
                if(writing){output=new ByteArrayOutputStream();advance();return;}
                ClipData clip=main.getSystemService(ClipboardManager.class).getPrimaryClip();
                CharSequence value=clip==null||clip.getItemCount()==0?null:clip.getItemAt(0).getText();
                if(value==null||value.length()==0||value.toString().indexOf(0)>=0){finish(65);return;}
                if(value.length()>LIMIT){finish(75);return;}
                input=value.toString().getBytes(Main.UTF8);
                if(input.length>LIMIT){finish(75);return;}
                advance();
                return;
            }
            Intent intent=new Intent(save?Intent.ACTION_CREATE_DOCUMENT:Intent.ACTION_OPEN_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE).setType(save?MIME[kind]:"*/*");
            if(save)intent.putExtra(Intent.EXTRA_TITLE,"Jalium."+KINDS[kind]);
            main.startActivityForResult(intent,PICK);
        }catch(RuntimeException error){finish(2);}
    }
    void picked(int result,Intent data){
        if(!busy()||uri!=null||kind==CLIP||kind==CUT)return;
        if(result!=Activity.RESULT_OK||data==null||data.getData()==null){ready(()->finish(1));return;}
        uri=data.getData();
        if(!"content".equals(uri.getScheme())){ready(()->finish(65));return;}
        if(writing){
            output=new ByteArrayOutputStream();
            ready(this::advance);
        }else{
            final Uri chosen=uri;
            final int expected=kind;
            main.io.execute(()->read(chosen,expected));
        }
    }
    void read(Uri file,int expected){
        try{
            int type=0;
            try(Cursor row=main.getContentResolver().query(file,
                new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE},null,null,null)){
                if(row!=null&&row.moveToFirst()){
                    if(!row.isNull(1)&&row.getLong(1)>LIMIT){ready(()->finish(75));return;}
                    if(!row.isNull(0)){
                        String name=row.getString(0).toLowerCase(Locale.ROOT);
                        for(int i=1;i<MIME.length;i++)if(name.endsWith("."+KINDS[i]))type=i;
                    }
                }
            }
            if(type==0){
                String mime=main.getContentResolver().getType(file);
                for(int i=1;i<MIME.length;i++)if(MIME[i].equalsIgnoreCase(mime))type=i;
            }
            if(type==0||expected!=ANY&&expected!=type){ready(()->finish(65));return;}
            ByteArrayOutputStream bytes=new ByteArrayOutputStream();
            try(InputStream in=main.getContentResolver().openInputStream(file)){
                if(in==null)throw new IOException();
                byte[] chunk=new byte[16384];
                for(int n;(n=in.read(chunk))>=0;){
                    if(n==0)throw new IOException();
                    if(n>LIMIT-bytes.size()){ready(()->finish(75));return;}
                    bytes.write(chunk,0,n);
                }
            }
            final int format=type;
            final byte[] value=bytes.toByteArray();
            ready(()->{kind=format;input=value;advance();});
        }catch(IOException|RuntimeException error){ready(()->finish(2));}
    }
    void write(){
        if(kind==CLIP||kind==CUT){
            try{
                String text=Main.UTF8.newDecoder().decode(ByteBuffer.wrap(output.toByteArray())).toString();
                if(text.isEmpty()||text.indexOf(0)>=0){finish(65);return;}
                main.getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("Jalium",text));
                finish(0);
            }catch(CharacterCodingException error){finish(65);}
             catch(RuntimeException error){finish(2);}
            return;
        }
        final ByteArrayOutputStream data=output;
        final Uri file=uri;
        main.io.execute(()->{
            try(OutputStream out=main.getContentResolver().openOutputStream(file,"wt")){
                if(out==null)throw new IOException();
                data.writeTo(out);
            }catch(IOException|RuntimeException error){ready(()->finish(2));return;}
            ready(()->finish(0));
        });
    }
    void advance(){
        // Yield between small batches so cancellation, IME and lifecycle
        // events can run. The UI thread alone ever enters the JAL program.
        for(int i=0;i<8;i++){
            int n=writing?0:Math.min(block.length,input.length-offset);
            if(n>0)System.arraycopy(input,offset,block,0,n);
            boolean last=!writing&&offset+n==input.length;
            int ack=exchange(main.ptr,main.w,main.h,main.pw,main.flags(),id|(kind<<16),
                offset,writing,last,block,n);
            if(ack==-2){close();main.fatal("文件传输帧无效");return;}
            if(ack<0){finish(75);return;}
            if(writing){
                n=ack&65535;
                output.write(block,0,n);
                if((ack&0x10000)!=0){write();return;}
            }else if(last){finish(-1);return;}
            offset+=n;
        }
        main.send(1,0,0,null);
        main.root.post(()->ready(this::advance));
    }
}
