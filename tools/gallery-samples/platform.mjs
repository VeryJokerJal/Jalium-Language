import {number, row, line, button, status, sample, toggle, change} from "./kit.mjs"

export function service(name){
  if(name.startsWith("PasswordBox"))return sample("编辑取件口令","私有缓冲区保存口令，绘制只使用遮罩。","根据光标位置合并提交的字素，清空时覆写旧数据。",
    "buffer secret[256];\nbuffer mask[768];\nbuffer input[4096];\nbuffer bytes[2]:u32;",
    `field=L.Box(box.x,box.y+16,box.width,42);
do UI.passwordBox(edit mask,20,field,"取件口令",secret[0..bytes[0]])?;
when bytes[0]==0 and bytes[1]==0 {
    do UI.hint(21,20,"输入测试口令")?;
}
${status('"每个字素显示一个掩码"',"box",60,"s.secondary")}
${button("清空口令")}`,
    `when e.kind==Window.focusIn and e.x==20 {bytes[1] -> 1;}
when e.kind==Window.focusOut and e.x==20 {bytes[1] -> 0;}
when UI.changed(e,20) {
    n=UI.readText(e,edit input)?;
    len=F.passwordEditAt(edit secret,bytes[0],
        input[0..n],Window.editTail(e)) catch err=>bytes[0];
    bytes[0] -> len;
    do Memory.fill(edit input[0..n],0)?;
}
when UI.clicked(e,10) or e.kind==Window.suspended {
    do Memory.fill(edit secret,0)?;
    bytes[0] -> 0;
}`)
  if(name==="WebView"||name==="WebBrowser")return sample("离线文档预览",
    "用本地标记排版，或在支持隔离文档的宿主中手动打开预览。",
    "选择视图时重置页码。内容来自本地常量，不访问网络。",
    `doc="<h2>今日计划</h2><p>整理样稿，核对清单。</p><blockquote>只使用本地内容</blockquote>";
buffer fragment[1024];
buffer runs[96]:u32;
buffer stack[64]:u32;
buffer pages[24]:u32;
buffer state[4]:u32;`,
    `available=OS.supported(state[0],OS.documents);
when available and state[1]==1 {
    do UI.webSurface(20,box,state[0],doc,"本地内容","预览文档")?;
    when state[2]!=OS.opened {
        area=L.Box(box.x,box.y,box.width,box.height-44);
        ${status('"点击预览在此打开"',"area",60,"s.secondary")}
    }
}
when !available or state[1]==0 {
    do UI.panel(box,10,s.border,s.control)?;
    do UI.webView(edit pages,edit fragment,edit runs,edit stack,30,
        L.inset(box,12)?,doc,15+state[1]*3,20,"今日计划")?;
}
when available {${button("切换系统预览")}}
when !available {${button("切换大字模式")}}`,
    `state[0] -> e.flags;
when e.kind==Window.focusIn {state[3] -> e.x;}
when UI.clicked(e,10) {
    state[1] -> state[1]^1;
    state[2] -> OS.idle;
    do Local.clear(edit pages)?;
}
when e.kind==Window.serviceResult and e.x==20 {
    state[2] -> OS.result(e,20,state[2])?;
}
do UI.webViewInput(edit pages,30,state[3],e)?;`)
  if(["CameraView","MediaElement","NotifyIcon"].includes(name)){
    const camera=name==="CameraView",media=name==="MediaElement",notify=name==="NotifyIcon"
    const label=camera?"本地相机预览":media?"选择并播放本地文件":"本地通知与托盘"
    const support=camera?"camera":media?"media":"notifications"
    const help=camera?"只预览画面，不录音":media?"选择本地音频或视频":"需先允许系统通知"
    const detail=camera?"在项目中启用相机权限":media?"播放时可以暂停或关闭":"授权后才会发送通知"
    const body=camera?`do UI.cameraView(20,box,flags,state,"预览","启用摄像头","关闭摄像头")?;`:media?`do UI.mediaElement(20,box,flags,state,"音视频","选择文件","播放","暂停","关闭")?;`:`when OS.supported(flags,OS.tray) {
    when data[3]==OS.opened or data[3]==OS.activated {
        do UI.action(20,${line(0)},flags,A.tray,"移除托盘图标","本地任务")?;
    }
    when data[3]!=OS.opened and data[3]!=OS.activated {
        do UI.action(20,${line(0)},flags,A.tray,"显示托盘图标","本地任务")?;
    }
}
do UI.action(21,${line(1)},flags,A.notification,"发送通知","本地任务已完成")?;`
    return sample(label,"先读取系统能力位，当前宿主未提供服务时禁用对应按钮。",
      "只有用户操作才能发起授权请求。结果事件带回控件编号与状态。",
      "buffer data[4]:u32;\nbuffer note[96];",
      `flags=data[0];
state=data[1];
${body}
${notify?"area="+line(2)+";":`area=L.Box(box.x,box.y,box.width,box.height-44);`}
${notify?"":`live=state==OS.playing or state==OS.paused
    or state==OS.ended or state==OS.opened;
when !live {`}
    n={
        data[2]!=0=>Memory.copy(edit note,"${detail}")?;
        state==OS.denied=>Memory.copy(edit note,"未获得权限")?;
        state==OS.failed=>Memory.copy(edit note,"服务不可用")?;
        state==OS.waiting=>Memory.copy(edit note,"等待选择或授权")?;
${notify?`        state==OS.opened=>Memory.copy(edit note,"已显示")?;
        state==OS.activated=>Memory.copy(edit note,"已激活")?;
        state==OS.stopped=>Memory.copy(edit note,"已移除")?;
`:""}        !OS.supported(flags,OS.${support})=>Memory.copy(edit note,"未启用此服务")?;
        Memory.copy(edit note,"${help}")?;
    };
    do UI.labelIn(60,0,A.status,A.centered,area,15,s.secondary,note[0..n])?;
${notify?"":"}"}
when data[2]==0 {${button("使用说明",10,"bar",false)}}
when data[2]!=0${notify?"":" and !live"} {${button("返回服务状态")}}${notify?"":`
when data[2]!=0 and live {${button(detail)}}`}`,
      `data[0] -> e.flags;
when UI.clicked(e,10) {data[2] -> data[2]^1;}
when e.kind==Window.serviceResult and (e.x==20 or e.x==21) {
    state=OS.result(e,e.x,data[1])?;
    data[1] -> state;${notify?`
    when e.x==20 {data[3] -> state;}`:""}
    data[2] -> 0;
}`)
  }
  if(name.includes("Terminal"))return sample("构建日志","用环形缓冲区保留最近 16 行，按终端调色板显示文本。","追加构建结果，使用滚轮或上下键翻阅记录。",
    "buffer log[32]:u32;\nbuffer text[2048];\nbuffer colors[164];\nbuffer view[2]:u32;",
    `n=UI.terminal(edit colors,20,box,log,text,view[0],14,"日志")?;
view[1] -> n;
${button("模拟构建")}`,
    `when e.state==0 {
    do T.init(edit log,edit text,64)?;
    do T.feed(edit log,edit text,"启动构建")?;
}
when UI.clicked(e,10) {
    do T.feed(edit log,edit text,"\\n\\x1b[92m✓\\x1b[0m 构建完成")?;
    view[0] -> 0;
}
when view[1]!=0 {
    offset=T.scroll(log,text,view[1],view[0],e)?;
    view[0] -> offset;
}`)
  if(name==="MediaVideoSurface")return sample("落日逐帧预览",
    "将 8 帧本地像素依次存入缓冲区。视频表面保持画幅比例，按索引选择其中一帧。",
    "点击播放或暂停，单步切换会停在新帧。程序挂起时停止计时。",
    "buffer pixels[1152]:u32;\nbuffer track[5]:u32;",
    `i=U.frameAt(track[1],320,8,true)?;
area=L.Box(box.x,box.y,box.width,box.height-36);
do UI.videoSurface(20,area,pixels,16,9,i,false,"太阳落入远山")?;
line=L.Box(box.x,box.y+box.height-28,box.width,26);
${number("i+1","line")}
when track[4]==Anim.playing {
    do UI.request()?;
    ${button("暂停",10,row(0))}
}
when track[4]!=Anim.playing {
    ${button("播放",10,row(0))}
}
${button("下一帧",11,row(1),false)}`,
    `when e.state==0 {
    do Anim.start(edit track,2560,0,false,false)?;
    do Anim.pause(edit track)?;
    each i<8 {
        sky=Anim.color(0xffffd7aa,0xff303957,i*1000/7)?;
        each j<144 {
            x=j%16;
            y=j/16;
            color={
                x+y>=12 and x<=y+4=>0xff255364;
                x+y>=7 and x<=y+1=>0xff528893;
                x>=10 and x<=11 and y>=i and y<=i+1=>0xffff9b40;
                y>=7=>0xff377a82;
                sky;
            };
            pixels[i*144+j] -> color;
        }
    }
}
when e.kind==Window.tick {do Anim.advance(edit track,e.x,false)?;}
when e.kind==Window.suspended {do Anim.pause(edit track)?;}
when UI.clicked(e,10) {
    when track[4]==Anim.playing {do Anim.pause(edit track)?;true=>0;}
    do Anim.resume(edit track)?;
}
when UI.clicked(e,11) {
    do Anim.pause(edit track)?;
    stamp=(track[1]/320+1)%8*320;
    do Anim.seek(edit track,stamp)?;
}`)
  throw new Error("Missing platform example for "+name)
}
