import {row, line, button, status, number, action, init, set, sample, toggle} from "./kit.mjs"

export function input(name){
  if(name==="RepeatButton")return sample("连续增加采购数量","按住主区连续增加，也能用右侧加号单次增加。",
    "按下时立即加一，等待 400 毫秒后每 100 毫秒重复。松开或取消抓取后停止。",
    "buffer hold[2]:u32;\nbuffer units[1]:u32;",
    `do UI.repeatButton(10,bar,hold[0]!=0,"按住连续增加","增加一件")?;
${number("units[0]")}
when hold[0]!=0 {do UI.request()?;}`,
    `step=UI.repeat(edit hold,10,e,400,100)?;
when step!=0 and units[0]<999 {units[0] -> units[0]+1;}`)
  if(name==="RadioButton")return sample("配送方式","两种配送方式共享一个选项索引。","根据按钮编号记录唯一的配送方式。",
    "buffer delivery[1]:u32;",`do UI.radioButton(10,${row(0)},delivery[0]==0,"送货上门")?;
do UI.radioButton(11,${row(1)},delivery[0]==1,"到店自提")?;
when delivery[0]==0 {
    ${status('"请填写收货地址"')}
}
when delivery[0]==1 {
    ${status('"请到服务台取货"')}
}`,`when e.kind==Window.action and (e.x==10 or e.x==11) {
    delivery[0] -> e.x-10;
}`)
  if(/Toggle|CheckBox/.test(name)){
    const method=name==="ToggleSwitch"?"toggleSwitch":name.endsWith("CheckBox")?"checkBox":"toggleButton"
    return sample("到货提醒","让选中状态和提醒文案读取同一个偏好。","只在用户激活提醒控件时切换设置。",
      "buffer notify[1]:u32;",`enabled=notify[0]==1;
do UI.${method}(10,bar,enabled,"到货提醒")?;
when enabled {
    ${status('"已订阅到货提醒"')}
}
when !enabled {
    ${status('"已关闭到货提醒"')}
}`,toggle("notify"))
  }
  if(/ComboBox|CompletionList|AutoComplete/.test(name)){
    const edit=!name.includes("ComboBox")
    return sample(edit?"查找收件城市":"选择收件城市",
      edit?"输入时按城市名过滤候选，回车确认当前项。":"下拉框和弹出列表共享一个选择状态。",
      "用原始条目编号保存结果，支持方向键、回车和 Esc。",
      `cities="杭州\\n上海\\n南京\\n苏州\\n扬州";
buffer matches[16]:u32;
buffer state[7]:u32;${edit?"\nbuffer draft[4096];":""}`,
      `v=List.Cursor(state[0],state[1],state[2],state[3],state[4],0);
anchor=L.Box(box.x,box.y,box.width,40);
${edit?`do UI.autoCompleteBox(10,anchor,v,"收件城市",draft[0..state[6]])?;
when state[6]==0 and state[5]!=10 {
    do UI.hint(20,10,"输入城市名")?;
}`:`do UI.comboBox(10,anchor,cities,matches,4,v,"选择城市")?;`}
do UI.flyout(10,box,cities,matches,4,v,"候选城市","没有匹配的城市")?;
when v.selected!=List.none {
    pos=List.position(matches,v.selected)?;
    item=List.item(matches,pos,cities.size)?;
    do UI.labelIn(30,0,A.status,A.centered,bar,16,s.accent,
        cities[item.first..item.end])?;
}`,
      `when e.state==0 {
    do List.filter(edit matches,cities,"")?;
    state[2] -> List.none;
    true=>0;
}
when e.kind==Window.focusIn {state[5] -> e.x;}
when e.kind==Window.focusOut {state[5] -> 0;}${edit?`
when UI.changed(e,10) {
    n=UI.readText(e,edit draft)?;
    state[6] -> n;
    do List.filter(edit matches,cities,draft[0..n])?;
    state[0] -> 0;
    state[1] -> 0;
    state[2] -> List.none;
    state[3] -> 1;
}`:""}
c=List.Cursor(state[0],state[1],state[2],state[3],0,0);
v=UI.choicesInput(matches,10,4,c,e,state[5],true)?;
state[0] -> v.first;
state[1] -> v.active;
state[2] -> v.selected;
state[3] -> v.opened;
state[4] -> v.focus;${edit?`
when v.changed!=0 {
    item=List.item(matches,v.active,cities.size)?;
    state[6] -> F.replace(edit draft,cities[item.first..item.end])?;
}`:""}`)
  }
  if(name==="EditorTextHint"||name==="TextBox"||name==="RibbonTextBox")
    return sample("订单备注","输入框为空时显示示例，键入后提示自动消失。",
      "仅在提交文本改变时更新缓冲区。按清空恢复提示。",
      "buffer text[4096];\nbuffer state[2]:u32;",
      `field=L.Box(box.x,box.y,box.width,42);
do UI.textBox(10,field,"订单备注",text[0..state[0]])?;
when state[0]==0 and state[1]==0 {
    do UI.hint(12,10,"例如，周末送达")?;
}
when state[0]!=0 {
    preview=L.Box(box.x,box.y+58,box.width,box.height-58);
    do UI.page(20,preview,text[0..state[0]],0,16,false)?;
}
${button("清空",11)}`,
      `when UI.changed(e,10) {
    state[0] -> UI.readText(e,edit text)?;
}
when e.kind==Window.focusIn and e.x==10 {state[1] -> 1;}
when e.kind==Window.focusOut and e.x==10 {state[1] -> 0;}
${action("state[0] -> 0;",11)}`)
  if(/CodeEditor|CodeViewport|SyntaxPreview|RichText|StickyNote/.test(name)){
    const code=/CodeEditor|CodeViewport|SyntaxPreview/.test(name)
    const src=code?"// 修改返回值\nmain noalloc = 42;":"今日清单\n核对发布说明"
    return sample(code?"编辑 JAL 源码":"编辑便签",
      code?"编辑第二行，预览区按整段源码重新分词。":"第二行单独编辑，标题和正文分别使用不同样式。",
      "提交的输入按字素替换当前行，撤销和重做保留其余文字。",
      `original=${JSON.stringify(src)};
buffer value[512];
buffer input[4096];
buffer journal[6304];
buffer lines[8]:u32;
buffer state[2]:u32;${code?`
buffer syntax[512];
buffer colors[612];`:""}`,
      `text=value[0..state[0]];
n=RD.lines(edit lines,text)?;
line=RD.line(lines[0..n],text,1)?;
field=L.Box(box.x,box.y+box.height-42,box.width,42);
do UI.textBox(10,field,"编辑第二行",text[line.first..line.end])?;
top=L.Box(box.x,box.y,box.width,box.height-82);
do UI.panel(top,10,s.border,s.control)?;
area=L.inset(top,10)?;
${code?`do Syn.highlight(edit syntax,text)?;
night=(s.base&255)<128;
do UI.codeView(edit colors,20,area,night,text,syntax[0..text.size],
    lines[0..n],0,n,14,"代码")?;`:`do UI.span(20,L.column(area,2,0,4)?,text[0..line.first-1],18,
        Rich.bold,s.text)?;
do UI.span(21,L.column(area,2,1,4)?,text[line.first..line.end],15,
    Rich.underline,s.accent)?;`}
when state[1]!=0 {
    warning=L.Box(box.x,field.y-32,box.width,28);
    do UI.label(40,A.status,warning,13,W.errorInk(s),"单行请限制在 480 字节内")?;
}
a={Ed.canRestore(journal,true)=>0;A.disabled;};
b={Ed.canRestore(journal,false)=>0;A.disabled;};
do UI.buttonIn(11,0,a,${row(0)},false,"撤销","")?;
do UI.buttonIn(12,0,b,${row(1)},false,"重做","")?;`,
      `when e.state==0 {
    state[0] -> Memory.copy(edit value,original)?;
    do Ed.start(edit journal,value.size,original,0,0)?;
    true=>0;
}
when UI.changed(e,10) {
    n=UI.readText(e,edit input)?;
    when n>480 {state[1] -> 1;true=>0;}
    each ch in input[0..n] {ch==10 or ch==13=>0;}
    m=RD.lines(edit lines,value[0..state[0]])?;
    r=Ed.commitLine(edit journal,edit value,state[0],
        lines[0..m],1,input[0..n])?;
    state[0] -> r.size;
    state[1] -> 0;
}
when e.kind==Window.action and (e.x==11 or e.x==12)
    and Ed.canRestore(journal,e.x==11) {
    r=Ed.restore(edit journal,edit value,e.x==11)?;
    state[0] -> r.size;
    state[1] -> 0;
}`)
  }
  if(/Split/.test(name))return sample("提交订单","主操作直接提交，右侧箭头展开可选操作。",
    "菜单支持方向键与 Esc。执行后收起并把焦点还给主操作。",
    `labels="保存草稿\\n提交并新建";
buffer items[7]:u32;
buffer modes[2]:u32;
buffer order[4]:u32;`,
    `bits={order[3]==10=>A.focus;0;};
do UI.splitButtonIn(10,0,bits,bar,"提交","其他操作",order[1]!=0)?;
ifOpen=order[1]!=0;
when ifOpen {
    area=L.Box(box.x,box.y+box.height-96,box.width,96);
    do UI.menu(20,area,labels,items,modes,0,order[3],"其他操作")?;
}
when !ifOpen {
    when order[0]==0 {${status('"订单尚未提交"')}}
    when order[0]==1 {${status('"已提交订单"')}}
    when order[0]==2 {${status('"已保存草稿"')}}
    when order[0]==3 {${status('"正在编辑下一份订单"')}}
}`,
    `when e.state==0 {do List.filter(edit items,labels,"")?;true=>0;}
when e.kind==Window.focusIn {order[2] -> e.x;}
order[3] -> 0;
when UI.clicked(e,10) {
    order[0] -> 1;
    order[1] -> 0;
    true=>0;
}
when UI.clicked(e,11) {
    order[1] -> order[1]^1;
    when order[1]!=0 {order[3] -> 21;}
    true=>0;
}
when order[1]!=0 {
    r=UI.commandsInput(20,modes,0,order[2],10,e)?;
    when r.index!=Cmd.none {order[0] -> r.index+2;}
    when r.close!=0 {order[1] -> 0;}
    order[3] -> r.focus;
}`)
  if(name.includes("Hyperlink"))return sample("退换货说明","用带下划线和访问状态的链接打开本地帮助内容。",
    "再次激活链接可收起说明。页面保留访问状态。",
    "buffer help[2]:u32;",
    `area=L.Box(bar.x+(bar.width-156)/2,bar.y,156,bar.height);
do UI.panel(box,12,s.border,s.control)?;
inside=L.inset(box,16)?;
do UI.labelIn(20,0,A.heading,A.bold,L.column(inside,4,0,0)?,17,s.text,
    "亚麻手提袋")?;
do UI.label(21,A.label,L.column(inside,4,1,0)?,14,s.secondary,
    "米白色    × 1    ¥68.00")?;
do UI.rect(inside.x,inside.y+inside.height/2,inside.width,1,s.border)?;
when help[0]==0 {
    ${status('"已签收"', "L.column(inside,4,3,0)?",60,"s.secondary")}
    do UI.hyperlink(10,area,"查看退换货说明",help[1]!=0)?;
}
when help[0]==1 {
    ${status('"在订单详情中选择售后服务"',"L.column(inside,4,2,0)?")}
    ${status('"按提示提交退货或换货申请"',"L.column(inside,4,3,0)?",61)}
    do UI.hyperlink(10,area,"收起说明",true)?;
}`,
    action("help[0] -> help[0]^1;\nhelp[1] -> 1;"))
  return sample("购物车数量","为加入购物车按钮分配稳定的操作编号。","每次点击增加一件商品，最多购买 99 件。",
    "buffer quantity[1]:u32;",`${number("quantity[0]")}
${button("加入购物车")}`,
    action("when quantity[0]<99 {\n    quantity[0] -> quantity[0]+1;\n}"))
}

export function range(name){
  if(name==="ScrollBar"||/Scroll|Virtual/.test(name)){
    const columns=name.includes("Wrap")?3:1
    return sample("仓库货架清单","计算可见窗口，只创建屏幕内的货架标签。共一万格。",
      "按住右侧滑块、拖动内容、滚轮或聚焦滚动条后用方向键翻页。",
      `columns=${columns};
buffer state[2]:u32;
buffer grab[1]:u32;
buffer touch[3]:u32;`,
      `v=SV.view(10000,columns,40,4,box.height,state[0])?;
track=L.Box(box.x+box.width-22,box.y,22,box.height);
do UI.scrollTrackArea(10,track,box,v.extent,box.height,v.offset,true,"货架滚动位置",0)?;
area=L.Box(box.x,box.y,box.width-26,box.height);
each i in v.first..v.end {
    b=SV.cell(v,area,i,4,4)?;
    when b.height>=4 {
        radius=L.constrain(b.height/2,1,8)?;
        do UI.rounded(b.x,b.y,b.width,b.height,radius,s.control)?;
    }
    when b.height>=24 {
        n=Convert.formatInto(edit digits,i+1)?;
        do UI.labelIn(20+i-v.first,0,A.label,A.centered,b,14,s.text,
            digits[0..n])?;
    }
}
${button("返回第一排",11)}`,
      `when e.kind==Window.focusIn {state[1] -> e.x;}
when e.kind==Window.focusOut {state[1] -> 0;}
v=SV.view(10000,columns,40,4,box.height,state[0])?;
track=L.Box(box.x+box.width-22,box.y,22,box.height);
a=SV.update(e,box,v.extent,v.offset,44,true,state[1]==10)?;
b=B.scroll(edit grab,e,track,v.extent,box.height,a,true)?;
area=L.Box(box.x,box.y,box.width-26,box.height);
state[0] -> SV.pan(edit touch,e,area,v.extent,b,true)?;
${action("state[0] -> 0;",11)}`)
  }
  if(name==="Thumb"||name==="Track"){
    const thumb=name==="Thumb"
    return sample(thumb?"选择录音区间":"浏览相册时间轴",
      thumb?"拖动带双线的手柄，选择 120 秒录音中的 20 秒。":"视口可容纳六张照片，轨道位置决定从第几张开始显示。",
      "拖动手柄或点击轨道翻页。聚焦后按方向键微调，Home 和 End 跳到两端。",
      "buffer state[2]:u32;\nbuffer grab[1]:u32;",
      `track=L.Box(box.x,box.y+box.height-48,box.width,40);
do UI.trackControl(10,track,
    ${thumb?"120,20":"30,6"},state[0],false,"${thumb?"录音片段起点":"相册位置"}")?;
${thumb?`band=L.Box(box.x,box.y+40,box.width,box.height-108);
v=B.thumb(band,120,20,state[0],false)?;
do UI.rounded(v.x,v.y,v.width,v.height,8,s.control)?;
each i<48 {
    w=L.row(band,48,i,2)?;
    h=8+(i*29+i*i*13)%(band.height-8);
    color={w.x>=v.x and w.x<v.x+v.width=>s.accent;s.secondary;};
    do UI.rounded(w.x,band.y+(band.height-h)/2,w.width,h,2,color)?;
}
${number("state[0]",'L.Box(box.x,box.y,box.width,32)')}
${status('"起点（秒）"','L.Box(box.x,box.y,96,32)',61,"s.secondary")}`:`shelf=L.Box(box.x,box.y,box.width,box.height-56);
each i<6 {
    card=L.grid(shelf,3,2,i,6)?;
    n=Convert.formatInto(edit digits,state[0]+i+1)?;
    tint=(G.hue((state[0]+i)*37)&0xffffff)|0x8c000000;
    do UI.rounded(card.x,card.y,card.width,card.height,8,s.control)?;
    do UI.rounded(card.x+12,card.y+8,card.width-24,5,2,tint)?;
    do UI.labelIn(30+i,0,A.label,A.centered,card,16,s.text,digits[0..n])?;
}`}
${button("回到起点",11)}`,
      `${init("state[0] -> "+(thumb?40:6)+";")}
when e.kind==Window.focusIn {state[1] -> e.x;}
when e.kind==Window.focusOut {state[1] -> 0;}
state[0] -> UI.trackInput(edit grab,10,e,
    ${thumb?"120,20":"30,6"},state[0],1,false,state[1])?;
${action("state[0] -> 0;",11)}`)
  }
  if(name==="RangeSlider")return sample("价格区间筛选","分别调整两端，或拖动中间的色带平移价格区间。",
    "靠近刻度时吸附，方向键每次调整一元。按 Esc 取消当前拖动。",
    `buffer price[18]:i64;
buffer stops[5]:i64;
buffer focus[1]:u32;
buffer scratch[128];
options() noalloc=Slider.options(Slider.discrete|Slider.tips|Slider.labels|Slider.snap,0);`,
    `track=L.Box(box.x,box.y+box.height/2+6,box.width,56);
do UI.valueSlider(edit scratch,20,track,box,price,options(),stops,"价格区间（元）")?;
each i<2 {
    cell=L.row(${line(0)},2,i,8)?;
    do UI.rounded(cell.x,cell.y,cell.width,cell.height,10,s.control)?;
    top=L.Box(cell.x,cell.y+3,cell.width,21);
    when i==0 {do UI.labelIn(30,0,A.label,A.centered,top,13,s.secondary,"最低价（元）")?;}
    when i==1 {do UI.labelIn(31,0,A.label,A.centered,top,13,s.secondary,"最高价（元）")?;}
    amount={i==0=>Slider.lower(price)?;Slider.upper(price)?;};
    n=Convert.formatInto(edit digits,u32.cast(amount))?;
    value=L.Box(cell.x,cell.y+22,cell.width,cell.height-23);
    do UI.nodeIn(60+i,0,A.status,A.centered|A.bold,value,22,s.text,
        digits[0..n],"")?;
}
${button("清除价格限制")}`,
    `when e.state==0 {
    each i<5 {stops[i]->i64.cast(i)*25;}
    do Slider.configureRange(edit price,i64(0),i64(100),i64(1),i64(10),
        i64(20),i64(80),i64(0),i64(100))?;
}
when e.kind==Window.focusIn {focus[0]->e.x;}
when e.kind==Window.focusOut and focus[0]==e.x {focus[0]->0;}
do UI.sliderInput(edit price,20,options(),stops,e,focus[0])?;
${action("do Slider.setValues(edit price,i64(0),i64(100))?;")}`)
  if(name==="ProgressBar")return sample("备份进度","将已完成文件数传给进度条。","每批完成 10 个文件。进度达到 100% 后可重新开始。",
    "buffer done[1]:u32;",`n=Convert.formatInto(edit digits,done[0])?;
digits[n] -> '%';
do UI.progressBar(20,L.Box(box.x,box.y+64,box.width,12),done[0],100,
    "文件备份",digits[0..n+1])?;
${status("digits[0..n+1]",line(2))}
when done[0]<100 {${button("完成下一批")}}
when done[0]==100 {${button("重新开始")}}`,action("done[0] -> (done[0]+10)%110;"))
  if(name==="TimePicker")return sample("每日提醒",
    "按分钟记录时间，小时和分钟分别调整。","步长为五分钟，跨过午夜后从当天零点开始。",
    "buffer time[2]:u32;\nbuffer clock[5];",
    `do UI.timePicker(edit clock,10,L.Box(box.x,box.y+36,box.width,40),
        time[0],"提醒时间")?;
do Calendar.formatTime(edit clock,time[0])?;
do UI.labelIn(30,0,A.status,A.centered|A.bold,
    L.Box(box.x,box.y+112,box.width,48),26,s.accent,clock)?;
${button("恢复上午八点",40)}`,
    `when e.state==0 or UI.clicked(e,40) {
    time[0] -> 480;
    true=>0;
}
when e.kind==Window.focusIn {time[1] -> e.x;}
when e.kind==Window.focusOut {time[1] -> 0;}
minutes=UI.pickTime(10,time[0],5,e,time[1])?;
time[0] -> minutes;`)
  if(name==="NumberBox")return sample("周末工坊预约",
    "输入一至八人，也可输入 2+3。超出范围时保留已确认人数。",
    "回车或移出焦点确认，Esc 恢复。上下键逐人调整，长按按钮连续调整。",
    `buffer guests[8]:i128;
buffer editor[36]:u32;
buffer draft[4096];
buffer input[4096];
buffer stack[128]:i128;
buffer scratch[512];
rules() noalloc = Numeric.spec(0,0,Numeric.integer|Numeric.expressions|Numeric.nonnegative);
options() noalloc = Amount.options(Amount.selectAll|Amount.hoverWheel);`,
    `field=L.Box(box.x,box.y+(box.height-112)/2,box.width,112);
do UI.numberEditor(edit scratch,10,field,guests,editor,draft,rules(),options(),
    "预订人数","预订人数","可预订 1 至 8 人","人数","N0","",""," 人","")?;
do UI.label(20,A.label,UI.row(bar,2,0)?,15,s.secondary,"已确认人数")?;
${number("u32.cast(guests[0])","UI.row(bar,2,1)?")}`,
    `when e.state==0 {
    do Amount.init(edit guests,edit editor,edit draft,rules(),options(),
        i128(2),i128(1),i128(8),i128(1),i128(3),i128(1),false)?;
}
n={UI.changed(e,11)=>UI.readText(e,edit input)?;0;};
do UI.editNumber(10,edit guests,edit editor,edit draft,edit stack,edit scratch,
    input[0..n],rules(),options(),"N0","",""," 人",e)?;`)
  const segmented=name==="SegmentedTrackBar",ticks=name==="TickBar"
  return sample(segmented?"十档音量调节":ticks?"音量与刻度":"播放器音量",
    segmented?"十个区间共用一条轨道，拖动后吸附到最近的刻度。":ticks?"按滑块两端的圆心定位刻度，主刻度间隔为 25。":"用同一数值显示音量和滑块位置。",
    "拖动、增减按钮和方向键共用同一个更新函数。",
    "buffer volume[1]:u32;\nbuffer drag[1]:u32;\nbuffer focus[1]:u32;",
    `do UI.${segmented?"segmentedTrackBar":"slider"}(10,bar,volume[0],100,${segmented?"10,":""}"音量","降低音量","提高音量")?;
${ticks?`rail=W.sliderRail(bar)?;
scale=L.Box(rail.x,bar.y-10,rail.width,12);
do UI.ticks(scale,20,5,s.secondary)?;
`:""}mid=box.y+box.height/2;
n=Convert.formatInto(edit digits,volume[0])?;
digits[n] -> '%';
do UI.nodeIn(60,0,A.status,A.centered|A.bold,
    L.Box(box.x,mid-68,box.width,48),32,s.text,digits[0..n+1],"")?;
levels=L.Box(box.x+(box.width-180)/2,mid,180,42);
each i<20 {
    item=L.row(levels,20,i,4)?;
    height=8+i*2;
    ink={5*i<volume[0]=>s.accent;s.track;};
    do UI.rounded(item.x,mid+48-height,item.width,height,2,ink)?;
}`,
    `${init("volume[0] -> 60;")}
when e.kind==Window.focusIn {focus[0] -> e.x;}
when e.kind==Window.focusOut {focus[0] -> 0;}
value=UI.slide(edit drag,10,e,volume[0],100,${segmented?10:5},focus[0])?;
volume[0] -> ${segmented?"B.segment(value,100,10)?":"value"};`)
}

export function schedule(name){
  if(name==="Calendar"||name==="CalendarDayButton")return sample("选择出行日期",
    "先选开始日，再选结束日。划线的日期不可用。",
    "允许跨月和反向选择，Shift 箭头扩展连续区间。",
    `buffer dates[6]:u32;
buffer blocked[4]:u32;
buffer rangeText[32];`,
    `r=Calendar.Range(dates[0],dates[1],dates[2],dates[3],dates[4]);
do UI.rangePicker(edit rangeText,10,box,r,20260101,20271231,blocked,
    "出行日历")?;
when r.pending!=0 {
    do UI.labelIn(60,0,A.status,A.centered,bar,14,s.accent,"再选择一个结束日")?;
}
when r.pending==0 and r.anchor==0 {
    do UI.labelIn(60,0,A.status,A.centered,bar,14,s.secondary,
        "点击开始日，划线日期不可用")?;
}
when r.pending==0 and r.anchor!=0 {
    do Calendar.formatDate(edit rangeText,Calendar.first(r))?;
    do Memory.copy(edit rangeText[10..13]," ~ ")?;
    do Calendar.formatDate(edit rangeText[13..32],Calendar.last(r))?;
    do UI.labelIn(60,0,A.status,A.centered,bar,14,s.accent,
        rangeText[0..23])?;
}`,
    `when e.state==0 {
    dates[2] -> 20261222;
    blocked[0] -> 20261224;
    blocked[1] -> 20261226;
    blocked[2] -> 20270110;
    blocked[3] -> 20270112;
    true=>0;
}
when e.kind==Window.focusIn {dates[5] -> e.x;}
when e.kind==Window.focusOut {dates[5] -> 0;}
r=Calendar.Range(dates[0],dates[1],dates[2],dates[3],0);
v=UI.pickRange(10,r,20260101,20271231,blocked,e,dates[5])?;
dates[0] -> v.anchor;
dates[1] -> v.edge;
dates[2] -> v.cursor;
dates[3] -> v.pending;
dates[4] -> v.focus;`)
  if(name==="DatePicker"||name==="DatePickerTextBox")return sample("预约送达日期",
    "月历与日期输入框共用日期值。输入合法的年、月、日后月历自动定位。",
    "使用方向键逐日调整日期，按 Esc 恢复上一次有效输入。",
    "buffer state[4]:u32;\nbuffer draft[4096];\nbuffer scratch[32];",
    `key=UI.datePickerTextBox(10,bar,"YYYY-MM-DD",draft[0..state[1]])?;
panel=L.Box(box.x,box.y-10,box.width,box.height);
do UI.datePickerIn(edit scratch,20,0,state[3],panel,state[0],20240101,
    20321231,"送达日期")?;
when key<20240101 or key>20321231 {
    when key!=0 {do UI.validationMark(10,W.errorInk(s))?;}
    do UI.fieldError(70,10,L.Box(bar.x,bar.y-22,bar.width,22),
        W.errorInk(s),13,"请输入有效日期（2024 至 2032 年）")?;
}`,
    `when e.state==0 {
    state[0] -> 20261222;
    state[1] -> Calendar.formatDate(edit draft,state[0])?;
    true=>0;
}
when e.kind==Window.focusIn {state[2] -> e.x;}
when e.kind==Window.focusOut {state[2] -> 0;}
state[3] -> 0;
when UI.changed(e,10) {
    state[1] -> UI.readText(e,edit draft)?;
    value=Calendar.parseDate(draft[0..state[1]]) catch err=>0;
    when value>=20240101 and value<=20321231 {state[0] -> value;}
    true=>0;
}
key=UI.pickDate(20,state[0],20240101,20321231,e,state[2])?;
when key!=state[0] and e.kind==Window.keyDown {state[3] -> A.focus;}
when key!=state[0] or e.kind==Window.keyDown and e.x==27
    or e.kind==Window.action and e.x>=31 and e.x<=61 {
    state[0] -> key;
    state[1] -> Calendar.formatDate(edit draft,key)?;
}`)
  return sample("预约到店日期","将可选日期映射到连续按钮编号。","换月后检查天数，避免选中不存在的日期。",
    "buffer booking[2]:u32;\nbuffer scratch[16];",
    `month=booking[0];
day=booking[1];
do UI.monthView(edit scratch,20,box,2026,month,day)?;
${number("month",row(0))}
${button("下个月",10,row(1))}`,
    `${init(set("booking",[1,15]))}
when e.kind==Window.action {
    days=Calendar.days(2026,booking[0])?;
    when e.x>=20 and e.x<20+days {
        booking[1] -> e.x-19;
    }
    when e.x==10 {
        booking[0] -> booking[0]%12+1;
        limit=Calendar.days(2026,booking[0])?;
        when booking[1]>limit {booking[1] -> limit;}
    }
}`)
}

export function color(name){
  if(name==="ColorPicker"||name==="ColorSpectrum"||name==="ColorPreview")return sample("标签颜色与透明度",
    "拖动色板与色相条，按 HSVA 调整色相、饱和度、明度和透明度。",
    "键盘可以逐步微调，各通道共享同一个颜色记录。",
    "buffer state[5]:u32;\nbuffer drag[1]:u32;\nbuffer hex[16];",
    `color=CP.Color(state[0],state[1],state[2],state[3]);
argb=UI.colorPicker(edit hex,10,box,color,"标签配色")?;
n=CP.formatHex(edit hex,argb,true)?;
do UI.labelIn(20,0,A.status,A.centered|A.bold,bar,16,s.text,hex[0..n])?;`,
    `when e.state==0 {
    state[0] -> 165;
    state[1] -> 780;
    state[2] -> 730;
    state[3] -> 255;
    true=>0;
}
when e.kind==Window.focusIn {state[4] -> e.x;}
when e.kind==Window.focusOut {state[4] -> 0;}
color=CP.Color(state[0],state[1],state[2],state[3]);
v=UI.colorPickerInput(edit drag,10,color,e,state[4])?;
state[0] -> v.hue;
state[1] -> v.saturation;
state[2] -> v.value;
state[3] -> v.alpha;`)
  return sample("标签配色","色带和预览色块共享色相角度。","点击色带获取色相，也能逐步切换颜色。",
    "buffer hue[1]:u32;",
    `ink=G.hue(hue[0]);
preview=${line(0,2)};
do UI.colorPreview(preview,ink)?;
do UI.${name==="ColorSpectrum"?"spectrum("+line(1,2)+",hue[0])":"ramp("+line(1,2)+")"}?;
${button("下一个色相")}`,
    `strip=${line(1,2)};
when e.kind==Window.pointerDown and L.contains(strip,e.x,e.y) {
    hue[0] -> (e.x-strip.x)*360/strip.width;
}
${action("hue[0] -> (hue[0]+30)%360;")}`)
}
