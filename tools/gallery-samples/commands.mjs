import {row, line, button, status, action, sample, toggle, change} from "./kit.mjs"

export function commandBar(quick){
  const start=quick?11:10
  const method=quick?`UI.quickAccess(10,bar,"重置",labels,items,modes,widths,"更多")?`:`UI.commandBar(10,bar,labels,items,modes,widths,"更多")?`
  return sample(quick?"常用工具":"格式工具栏","缩窄窗口时，多出的工具按原顺序进入更多菜单。",
    "工具栏和菜单共用同一组选择状态，按 Esc 关闭菜单。",
    `labels="加粗\\n倾斜\\n下划线\\n居中\\n标记";
buffer items[16]:u32;
buffer modes[5]:u32;
buffer widths[5]:u32;
buffer view[4]:u32;`,
    `plan=${method};
when view[0]!=0 and plan.overflow!=0 {
    h=plan.overflow*36+8;
    pop=L.Box(box.x+box.width-168,box.y+box.height-h,168,h);
    do UI.menu(20,pop,labels,items,modes,plan.visible,view[2],"更多格式")?;
}
when view[0]==0 or plan.overflow==0 {
    bold={(modes[0]&Cmd.checked)!=0=>A.bold;0;};
    style={(modes[1]&Cmd.checked)!=0=>A.italic;0;};
    align={(modes[3]&Cmd.checked)!=0=>A.centered;0;};
    ink={(modes[4]&Cmd.checked)!=0=>s.accent;s.text;};
    do UI.labelIn(30,0,A.label,bold|style|align,box,18,ink,"每周简报")?;
    when (modes[2]&Cmd.checked)!=0 {
        x={align!=0=>box.x+(box.width-72)/2;box.x;};
        do UI.rect(x,box.y+box.height/2+14,72,1,ink)?;
    }
}`,
    `when e.state==0 {
    do List.filter(edit items,labels,"")?;
    each i<5 {widths[i] -> 74;modes[i] -> Cmd.toggle;}
    true=>0;
}
view[2] -> 0;
when e.kind==Window.focusIn {view[1] -> e.x;}
when e.kind==Window.resized {view[0] -> 0;}
when e.kind==Window.action {
    ${quick?`when e.x==10 {
        each i<5 {modes[i] -> Cmd.toggle;}
        view[0] -> 0;
        true=>0;
    }
    `:""}when e.x>=${start} and e.x<${start+5} {
        i=e.x-${start};
        modes[i] -> modes[i]^Cmd.checked;
        view[0] -> 0;
        true=>0;
    }
    when e.x==${start+5} {
        fit=Cmd.measure(widths,box.width-${quick?80:0},4,32)?;
        view[0] -> view[0]^1;
        view[3] -> fit.visible;
        view[2] -> 21+fit.visible;
        true=>0;
    }
}
when view[0]!=0 {
    r=UI.commandsInput(20,modes,view[3],view[1],${start+5},e)?;
    when r.index!=Cmd.none {modes[r.index] -> modes[r.index]^Cmd.checked;}
    view[2] -> r.focus;
    when r.close!=0 {view[0] -> 0;}
}`)
}

export function fileMenu(name){
  const flyout=/Flyout|Popup|Context|Ribbon/.test(name)
  return sample(flyout?"导出菜单":"文件菜单","勾选自动保存，或进入导出子菜单选择文件格式。",
    "用方向键跳过禁用项。右方向键展开子菜单，Esc 逐级返回。",
    `names="自动保存\\n导出为\\n打印\\n关闭";
kinds="纯文本\\n网页\\n返回上级";
buffer rows[13]:u32;
buffer formats[10]:u32;
buffer modes[4]:u32;
buffer extra[3]:u32;
buffer state[5]:u32;`,
    `bit={state[2]==10=>A.focus;0;};
do UI.buttonIn(10,0,bit,bar,true,"文件","")?;
menu=L.Box(box.x,box.y+box.height-176,box.width,176);
when state[0]==1 {
    do UI.menu(20,menu,names,rows,modes,0,state[2],"文件")?;
}
when state[0]==2 {
    do UI.menu(30,menu,kinds,formats,extra,0,state[2],"导出为")?;
}
when state[0]==0 {
    when state[3]==0 {${status('"选择文件操作"')}}
    when state[3]==1 {${status('"纯文本格式"')}}
    when state[3]==2 {${status('"网页格式"')}}
}`,
    `when e.state==0 {
    do List.filter(edit rows,names,"")?;
    do List.filter(edit formats,kinds,"")?;
    modes[0] -> Cmd.toggle;
    modes[1] -> Cmd.submenu;
    modes[2] -> Cmd.disabled;
    state[0] -> ${flyout?0:1};
    true=>0;
}
state[2] -> 0;
when e.kind==Window.focusIn {state[1] -> e.x;}
when UI.clicked(e,10) {
    show={state[0]==0=>1;0;};
    state[0] -> show;
    when show==1 {state[2] -> 21;}
    true=>0;
}
when state[0]==1 {
    r=UI.commandsInput(20,modes,0,state[1],10,e)?;
    state[2] -> r.focus;
    when r.index==0 {modes[0] -> modes[0]^Cmd.checked;}
    when r.index==1 {state[0] -> 2;state[2] -> 31;}
    when r.close!=0 {state[0] -> 0;}
    true=>0;
}
when state[0]==2 {
    r=UI.commandsInput(30,extra,0,state[1],22,e)?;
    state[2] -> r.focus;
    when r.close!=0 or e.kind==Window.keyDown and e.x==37 {
        state[0] -> 1;
        state[2] -> 22;
        when r.index<2 {
            state[3] -> r.index+1;
            state[0] -> 0;
            state[2] -> 10;
        }
    }
}`)
}

export function ribbon(name){
  if(name==="RibbonQuickAccessToolBar")return commandBar(true)
  if(name.startsWith("RibbonGallery"))return sample("主题色样",
    "六种主题色组成两行，每个色样同时显示名称、颜色和选中状态。",
    "点击色样或用方向键移动，选中的颜色应用到下方预览。",
    `titles="薄荷\\n湖蓝\\n海棠\\n暮紫\\n金橙\\n青柠";
buffer items[19]:u32;
buffer colors[6]:u32;
buffer state[3]:u32;`,
    `do UI.gallery(10,box,titles,items,colors,3,0,state[0],state[2],"主题色")?;
do UI.rounded(bar.x,bar.y,bar.width,bar.height,9,colors[state[0]])?;`,
    `when e.state==0 {
    do List.filter(edit items,titles,"")?;
    colors[0] -> 0xff36b599;
    colors[1] -> 0xff5090ef;
    colors[2] -> 0xffeb748a;
    colors[3] -> 0xff946ace;
    colors[4] -> 0xffe7a33e;
    colors[5] -> 0xff9ed45e;
    true=>0;
}
state[2] -> 0;
when e.kind==Window.focusIn {state[1] -> e.x;}
when e.kind==Window.focusOut {state[1] -> 0;}
when e.kind==Window.action and e.x>=11 and e.x<=16 {state[0] -> e.x-11;}
when e.kind==Window.keyDown and state[1]>=11 and state[1]<=16 {
    state[0] -> Rib.move(state[1]-11,6,3,2,e.x)?;
    state[2] -> 11+state[0];
}`)
  return sample("画布功能区","选择图片后显示上下文选项卡，移除选择时回到常规工具。",
    "按方向键切换选项卡。选项卡过滤后仍沿用原始编号。",
    `tabs="开始\\n插入\\n图片";
actions="对齐\\n阴影\\n描边";
buffer required[3]:u32;
buffer disabled[3]:u32;
buffer index[10]:u32;
buffer modes[3]:u32;
buffer items[10]:u32;
buffer tools[3]:u32;
buffer widths[3]:u32;
buffer state[5]:u32;`,
    `active=Rib.tabs(edit index,edit modes,tabs,required,
    disabled,state[0],state[1])?;
strip=L.Box(box.x,box.y,box.width,40);
do UI.tabStrip(10,strip,tabs,index,modes,required,active,state[3],
    "工具")?;
section=L.Box(box.x,box.y+52,box.width,76);
when active==0 {${status('"请选择画布上的图片"',"section")}}
when active==1 {${status('"插入图片、形状和文字"',"section")}}
when active==2 {
    do UI.group(20,section,"图片效果",actions,items,tools,widths,"更多")?;
}
do UI.toggleButton(30,bar,state[0]!=0,"选中图片")?;`,
    `when e.state==0 {
    required[2] -> 1;
    do List.filter(edit items,actions,"")?;
    each i<3 {tools[i] -> Cmd.toggle;widths[i] -> 72;}
    true=>0;
}
state[3] -> 0;
when e.kind==Window.focusIn {state[2] -> e.x;}
when e.kind==Window.focusOut {state[2] -> 0;}
when UI.clicked(e,30) {
    state[0] -> state[0]^1;
    state[1] -> state[0]*2;
    true=>0;
}
when e.kind==Window.action and e.x>=22 and e.x<=24 {
    id=e.x-22;
    tools[id] -> tools[id]^Cmd.checked;
}
n=List.count(index)?;
r=UI.navigationInput(10,modes[0..n],state[1],state[2],false,e)?;
state[1] -> index[3+3*r.index];
state[3] -> r.focus;`)
}

export function notice(name){
  if(/Separator/.test(name))return sample("订单结算","用分隔线区分商品明细和付款信息。","收起明细后显示订单总额，重新打开可以查看折扣。",
    "buffer folded[1]:u32;",`when folded[0]==0 {
    ${status('"商品合计  ¥120"',line(0,4))}
    ${status('"会员优惠  −¥12"',line(1,4),62,"s.accent")}
    do UI.divider(20,${line(2,4)},"支付信息")?;
    ${status('"实付  ¥108"',line(3,4),61)}
    ${button("收起明细")}
}
when folded[0]!=0 {
    ${status('"实付  ¥108"',"box",61)}
    ${button("查看明细")}
}`,toggle("folded"))
  if(name==="FontDialogWindow")return sample("字体预览与应用","预览独立于已应用的字号和样式。","应用后再修改，用取消恢复上次保存的格式。",
    "buffer font[4]:u32;\nbuffer saved[1]:u32;\nbuffer temp[16];",
    `do UI.fontDialog(edit temp,20,box,font,false,"选择格式","Jalium 中文")?;
${status('"修改后可应用，或取消更改"',"bar")}`,
    `when e.state==0 {do FD.begin(edit font,22,0)?;}
when e.kind==Window.focusIn {saved[0] -> e.x;}
when e.kind==Window.focusOut {saved[0] -> 0;}
do UI.fontDialogInput(edit font,20,saved[0],e)?;`)
  if(/TitleBar|Window/.test(name))return sample("报表窗口标题栏","用同一组标题栏控件实现最小化、最大化、还原和关闭预览。","预览中的命令只改变报表区域，关闭之后可重新打开。",
    "buffer state[2]:u32;\nbuffer sales[7]:u32;",
    `when state[1]==0 {
    w={state[0]==1=>box.width;L.constrain(box.width*3/4,208,box.width)?;};
    h={state[0]==1=>box.height;156;};
    x=box.x+(box.width-w)/2;
    y=box.y+(box.height-h)/2;
    do UI.panel(L.Box(x,y,w,h),8,s.border,s.base)?;
    do UI.titleBar(20,L.Box(x+1,y+1,w-2,38),"销售报表",state[0]==1)?;
    plot=L.Box(x+14,y+52,w-28,h-66);
    do UI.plotGrid(plot,4,1,s.track)?;
    do UI.series(plot,P.bars,sales,100,5,s.secondary,s.accent)?;
    when state[0]==0 {${button("最大化预览")}}
    when state[0]==1 {${button("还原预览")}}
}
when state[1]==1 {
    ${status('"报表已最小化"')}
    ${button("恢复预览")}
}
when state[1]==2 {
    ${status('"报表已关闭"')}
    ${button("重新打开报表")}
}`,
    `when e.state==0 {
    each i<7 {sales[i] -> 24+i*6+i*11%35;}
}
when e.kind==Window.action {
    when e.x==10 and state[1]!=0 {state[1] -> 0;true=>0;}
    when e.x==10 or e.x==22 {state[0] -> state[0]^1;}
    when e.x==21 {state[1] -> 1;}
    when e.x==23 {state[1] -> 2;state[0] -> 0;}
}`)
  if(name==="ContentDialog")return sample("移除收藏确认","模态框打开时，焦点只能在取消和移除之间移动。",
    "确认后移除，Esc 或取消则保留收藏，关闭时恢复按钮焦点。",
    "buffer state[5]:u32;",
    `bit={state[2]==10=>A.focus;0;};
when state[4]==0 {
    do UI.buttonIn(10,0,bit,bar,false,"取消收藏","")?;
}
when state[4]!=0 {
    do UI.buttonIn(10,0,bit,bar,true,"重新收藏","")?;
}
dialog=OL.Dialog(state[0],state[1],state[2],state[3]);
screen=L.Box(box.x,box.y,box.width,box.height+52);
width=L.constrain(box.width-8,212,350)?;
do UI.contentDialog(20,screen,OL.center(screen,width,176)?,dialog,
    "移除收藏","要将这篇文章从收藏中移除吗？","移除","取消")?;`,
    `state[2] -> 0;
when state[0]!=0 {
    d=OL.Dialog(1,state[1],0,OL.pending);
    r=UI.respond(20,d,e,false)?;
    state[0] -> r.open;
    state[2] -> r.focus;
    state[3] -> r.result;
    when r.result==OL.accepted {state[4] -> 1;}
    true=>0;
}
when UI.clicked(e,10) {
    when state[4]==1 {state[4] -> 0;true=>0;}
    d=UI.show(20,10)?;
    state[0] -> d.open;
    state[1] -> d.restore;
    state[2] -> d.focus;
    state[3] -> d.result;
}`)
  if(name==="ToolTip")return sample("按钮说明","提示根据锚点位置放在上方或下方，不占用键盘焦点。",
    "聚焦按钮显示提示，按 Esc 关闭，也可切换锚点观察位置变化。",
    "buffer state[2]:u32;",
    `y={state[1]==0=>box.y;box.y+box.height-40;};
anchor=L.Box(box.x+(box.width-180)/2,y,180,40);
${button("查看说明",10,"anchor",false)}
when state[0]!=0 {
    do UI.toolTip(20,box,anchor,180,"按 Esc 关闭提示")?;
}
${button("改变锚点",11)}`,
    `when e.kind==Window.focusIn and e.x==10
    or UI.clicked(e,10) {state[0] -> 1;}
when e.kind==Window.keyDown and e.x==27
    or e.kind==Window.focusOut and e.x==10 {state[0] -> 0;}
when UI.clicked(e,11) {
    state[1] -> state[1]^1;
    state[0] -> 1;
}`)
  if(name.startsWith("ToastNotification"))return sample("保存和导出通知",
    "定时通知和常驻通知共用队列。同一任务再次完成会刷新已有消息。",
    "点击关闭或等待倒计时结束。关闭按钮有焦点时暂停计时。",
    "buffer queue[7]:u32;\nbuffer paused[1]:u32;",
    `${button("保存",10,row(0))}
${button("导出",11,row(1),false)}
when queue[0]==0 {
    ${status('"发布计划（草稿）"',line(0))}
    ${status('"保存或导出后在这里查看通知"',line(1),61,"s.secondary")}
}
each i<queue[0] {
    toast=L.Box(box.x,box.y+i*64,box.width,56);
    when queue[3*i+1]==1 {
        do UI.toast(20,toast,queue,i,"已保存草稿")?;
    }
    when queue[3*i+1]==2 {
        do UI.toast(30,toast,queue,i,"导出预览已准备好")?;
    }
}
when paused[0]==0 and OL.needsTick(queue)? {do UI.request()?;}`,
    `when e.kind==Window.focusIn and e.x==21 {paused[0] -> 1;}
when e.kind==Window.focusOut and e.x==21 {paused[0] -> 0;}
close={e.kind!=Window.action=>0;e.x==21=>1;e.x==31=>2;0;};
when close==1 {paused[0] -> 0;}
do OL.advance(edit queue,e,close,paused[0]!=0)?;
when UI.clicked(e,10) {
    time={Theme.reduced(e.flags)=>0;4200;};
    do OL.post(edit queue,1,time)?;
}
${action("do OL.post(edit queue,2,0)?;",11)}`)
  if(name==="SplashScreen")return sample("排版工具启动页",
    "把真实完成的工作量和本地化状态文字交给启动页。","用按钮模拟模块就绪。最后一步后可以重新演示。",
    "buffer step[1]:u32;",
    `n=step[0]+1;
${["载入字体","读取样式","还原工作区","工作区已就绪"].map((t,i)=>`when n==${i+1} {
    do UI.splash(20,box,"文档工作台","${t}",n,4)?;
}`).join("\n")}
when n<4 {${button("完成当前步骤")}}
when n==4 {${button("重新演示")}}`,change("step",4))
  if(name.startsWith("StatusBar")){
    const item=name==="StatusBarItem"
    return sample(item?"文件同步状态":"同步工作区",
      "把本地文件列表和状态栏放在不同的布局区域。","逐项完成同步，状态和计数根据已完成的文件数刷新。",
      "buffer done[1]:u32;"+(item?"":"\nbuffer digits[3];"),
      `n=(done[0]&1)+(done[0]>>1&1)+(done[0]>>2&1);
files=L.Box(box.x,box.y,box.width,box.height-50);
${["活动海报","产品手册","发布清单"].map((t,i)=>`do UI.checkBox(${30+i},L.column(files,3,${i},2)?,(done[0]&${1<<i})!=0,
    "${t}")?;`).join("\n")}
line=L.Box(box.x,box.y+box.height-40,box.width,40);
${item?"":`digits[0] -> '0'+n;
digits[1] -> '/';
digits[2] -> '3';`}
when n<3 {
    do UI.${item?"statusItem":"statusBar"}(20,line,
        s.secondary,"等待同步"${item?"":",digits[0..3],64"})?;
    ${button("同步下一份")}
}
when n==3 {
    do UI.${item?"statusItem":"statusBar"}(20,line,
        s.accent,"已全部同步"${item?"":",digits[0..3],64"})?;
    ${button("重新开始")}
}`,
      `when UI.clicked(e,10) {
    when done[0]==7 {done[0] -> 0;true=>0;}
    done[0] -> done[0]|(done[0]+1);
}
when e.kind==Window.action and e.x>=30 and e.x<=32 {
    done[0] -> done[0]^(1<<(e.x-30));
}`)
  }
  return sample("草稿保存提示","保存完成后显示可关闭的状态提示。","区分保存和关闭，关闭提示时保留草稿。",
    "buffer visible[1]:u32;\nbuffer draft[4096];\nbuffer size[1]:u32;",
    `area=L.Box(box.x,box.y+14,box.width,44);
do UI.textBox(11,area,"草稿",draft[0..size[0]])?;
when visible[0]==1 {
    do UI.infoBar(20,L.Box(box.x,box.y+76,box.width,52),"草稿已保留在本页","关闭提示")?;
}
when visible[0]==0 {
    ${status('"编辑后可在本页保留草稿"',line(2),60,"s.secondary")}
}
${button("保留草稿")}`,`when e.state==0 {size[0] -> Memory.copy(edit draft,"周五交付样稿")?;}
when UI.changed(e,11) {
    size[0] -> UI.readText(e,edit draft)?;
    visible[0] -> 0;
}
${action("visible[0] -> 1;")}
${action("visible[0] -> 0;",21)}`)
}
