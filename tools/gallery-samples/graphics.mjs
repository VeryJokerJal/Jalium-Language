import {landscape, row, button, number, action, init, set, sample, toggle, change} from "./kit.mjs"

export function chart(name){
  if(name==="PieChart"||name==="TreeMap"){
    const pie=name==="PieChart"
    return sample("订单渠道占比",pie?"按门店、外卖、自提的顺序传入订单量和颜色。":"用矩形面积表示各渠道的订单量。",
      "点击渠道新增一单，下一帧按新总量计算占比。",
      "buffer orders[3]:u32;\nbuffer colors[3]:u32;",
      `// 同一索引对应同一渠道的数量、颜色和按钮。
${set("colors",["0xff239d83","0xff9472eb","0xffe89b47"])}
plot=L.Box(box.x,box.y,box.width,box.height-36);
do UI.${pie?"ring":"treeMap"}(plot,orders,colors${pie?",44":""})?;
total=orders[0]+orders[1]+orders[2];
${pie?number("total","plot")+"\n":""}// 每个按钮上方显示对应的订单占比。
each i<3 {
    cell=L.row(bar,3,i,6)?;
    percent=P.percent(orders,i)?;
    n=Convert.formatInto(edit digits,percent)?;
    digits[n] -> '%';
    label=L.Box(cell.x,bar.y-40,cell.width,28);
    do UI.nodeIn(20+i,0,A.status,A.centered,label,15,s.text,
        digits[0..n+1],"")?;
    do UI.rect(cell.x,bar.y-7,cell.width,4,colors[i])?;
}
${["门店","外卖","自提"].map((t,i)=>button(t+" +1",10+i,row(i,3),false)).join("\n")}`,
      `// 初次打开时载入当天已有的订单。
${init(set("orders",[48,32,20]))}
when e.kind==Window.action and e.x>=10 and e.x<=12 {
    channel=e.x-10;
    when orders[channel]<65535 {
        orders[channel] -> orders[channel]+1;
    }
}`)
  }
  if(name==="GaugeChart")return sample("每日发货目标","仪表指针和进度文字共用已出库数量。",
    "扫码出库后更新读数，也可以撤销本次出库。",
    "buffer shipped[1]:u32;\nbuffer work[4]:u32;\nbuffer digits[32];",
    `do UI.gauge(edit work,edit digits,20,box,shipped[0],100,"每日发货")?;
${button("撤销一件",10,row(0),false)}
${button("确认出库",11,row(1))}`,
    `${init("shipped[0] -> 73;")}
${action("when shipped[0]>0 {shipped[0] -> shipped[0]-1;}")}
${action("when shipped[0]<100 {shipped[0] -> shipped[0]+1;}",11)}`)
  if(name==="ScatterPlot")return sample("七次抽检结果","每组数据由横纵两个数值组成，选中项使用强调色。",
    "点击离采样点较近的位置选中它。也可用按钮依次查看读数。",
    "buffer xy[14]:u32;\nbuffer selected[1]:u32;",
    `do UI.plotGrid(box,4,5,s.track)?;
i=selected[0];
do UI.scatter(box,xy,100,100,i,s.secondary,s.accent)?;
${number("xy[i*2+1]",row(0))}
${button("下一组",10,row(1))}`,
    `${init(set("xy",[16,34,19,48,30,72,40,61,55,88,62,67,84,93]))}
when e.kind==Window.pointerDown {
    i=H.nearest(box,xy,100,100,e.x,e.y,22)?;
    when i!=H.none {selected[0] -> i;}
}
${change("selected",7)}`)
  if(name==="ChartLegend"||name==="ChartTooltip")return sample("近七日订单量",
    "两组数据共享坐标轴与当前日期，点击图例可分别隐藏。",
    "拖动图表或使用左右方向键查看选定日期下的订单数。",
    `names="本周\\n上周";
buffer daily[7]:u32;
buffer previous[7]:u32;
buffer rows[7]:u32;
buffer colors[2]:u32;
buffer capture[1]:u32;
buffer state[3]:u32;`,
    `i=state[0];
colors[0] -> s.accent;
colors[1] -> 0xff9776ed;
g=UI.axes(edit digits,10,box,P.line,7,100,4,i)?;
do UI.chartCursor(40,g,"选择日期")?;
when (state[1]&2)!=0 {
    do UI.curve(g,P.line,previous,100,i,colors[1],s.control,true,false)?;
}
when (state[1]&1)!=0 {
    do UI.curve(g,P.line,daily,100,i,colors[0],s.control,true,false)?;
    n=Convert.formatInto(edit digits,daily[i])?;
    do UI.tip(45,g,P.line,daily,100,i,52,digits[0..n])?;
}
when state[1]==2 {
    m=Convert.formatInto(edit digits,previous[i])?;
    do UI.tip(45,g,P.line,previous,100,i,52,digits[0..m])?;
}
do UI.legend(50,bar,names,rows,colors,state[1])?;`,
    `when e.state==0 {
    do List.filter(edit rows,names,"")?;
    each i<7 {
        daily[i] -> 31+i*6+i*7%24;
        previous[i] -> 18+i*4+i*5%12;
    }
    state[0] -> 3;
    state[1] -> 3;
    true=>0;
}
when e.kind==Window.focusIn {state[2] -> e.x;}
when e.kind==Window.focusOut {state[2] -> 0;}
state[1] -> UI.toggleSeries(50,2,state[1],e)?;
state[0] -> UI.selectPoint(edit capture,40,P.line,7,state[0],state[2],e)?;`)
  if(name==="GanttChart")return sample("项目交付排期","每项任务记录开始日和结束日，背景刻度间隔四天。",
    "切换加急排期时，开发结束、验收开始和交付日一起变化。",
    "buffer plan[6]:u32;\nbuffer urgent[1]:u32;",
    `handoff=12-urgent[0]*3;
${set("plan",[0,4,4,"handoff","handoff","handoff+3"])}
plot=L.Box(box.x+48,box.y+28,box.width-60,box.height-28);
each j<5 {
    x=plot.x+(plot.width-1)*j/4;
    n=Convert.formatInto(edit digits,j*4)?;
    do UI.labelIn(20+j,0,A.label,A.centered,L.Box(x-12,box.y,24,22),13,
        s.secondary,digits[0..n])?;
    do UI.rect(x,plot.y,1,plot.height,s.track)?;
}
keys=L.Box(box.x,plot.y,44,plot.height);
${["设计","开发","验收"].map((t,i)=>`do UI.label(${30+i},A.label,L.column(keys,3,${i},2)?,14,s.text,"${t}")?;`).join("\n")}
do UI.gantt(plot,plan,16,s.accent,s.secondary)?;
when urgent[0]==0 {${button("提前三天交付")}}
when urgent[0]!=0 {${button("恢复原定排期")}}`,toggle("urgent"))
  if(name==="CandlestickChart")return sample("近七日价格走势",
    "每组报价依次为开盘、最高、最低、收盘。坐标轴和图形共用上下限。",
    "点击选择交易日，按右侧按钮更新当日收盘价。最高价和纵轴同步调整。",
    "buffer prices[28]:u32;\nbuffer pick[2]:u32;\nbuffer grab[1]:u32;",
    `day=pick[0];
ceiling:=72;
each i<7 {
    high=prices[i*4+1];
    when high>ceiling {ceiling -> (high+7)/8*8;}
}
g=UI.scaleAxes(edit digits,30,box,P.bars,7,32,ceiling,4,day)?;
plot=L.Box(g.x,g.y+6,g.width,g.height-11);
cell=L.row(g,7,day,0)?;
do UI.rounded(cell.x,g.y,cell.width,g.height,6,
    (s.accent&0xffffff)|0x18000000)?;
do UI.candleRange(plot,prices,32,ceiling,0xff249b80,0xffde6458)?;
do UI.chartCursor(20,g,"选择交易日")?;
${number("prices[day*4+3]",row(0))}
off={prices[day*4+3]>=100=>A.disabled;0;};
do UI.buttonIn(10,0,off,${row(1)},true,"收盘价 +1","")?;`,
    `${init(set("prices",[48,63,44,58,58,66,40,45,45,60,41,54,54,61,51,58,58,60,47,48,48,65,42,57,57,67,54,62])+"\npick[0] -> 6;")}
when e.kind==Window.focusIn {pick[1] -> e.x;}
when e.kind==Window.focusOut {pick[1] -> 0;}
pick[0] -> UI.selectPoint(edit grab,20,P.bars,7,pick[0],pick[1],e)?;
${action(`p=pick[0]*4;
when prices[p+3]<100 {
    prices[p+3] -> prices[p+3]+1;
    when prices[p+3]>prices[p+1] {prices[p+1] -> prices[p+3];}
}`)}`)
  if(name==="Heatmap")return sample("客服时段负载",
    "行表示班次，列表示周一至周日。颜色深浅随工单数量变化。",
    "点击选择时段，再新增工单。方向键在相邻时段间移动。",
    "buffer tickets[21]:u32;\nbuffer pick[2]:u32;",
    `plot=L.Box(box.x+28,box.y+24,box.width-28,box.height-24);
days="一二三四五六日";
shifts="早中晚";
each i<7 {
    r=L.row(plot,7,i,3)?;
    do UI.labelIn(30+i,0,A.label,A.centered,L.Box(r.x,box.y,r.width,22),
        13,s.secondary,days[i*3..i*3+3])?;
}
each i<3 {
    c=L.column(plot,3,i,3)?;
    do UI.label(40+i,A.label,L.Box(box.x,c.y,24,c.height),14,s.secondary,
        shifts[i*3..i*3+3])?;
}
do UI.heatmap(plot,tickets,7,100,s.track,s.accent)?;
do UI.chartCursor(20,plot,"选择时段")?;
cell=L.grid(plot,7,3,pick[0],3)?;
do UI.outline(cell.x,cell.y,cell.width,cell.height,5,2,s.text)?;
${number("tickets[pick[0]]",row(0))}
off={tickets[pick[0]]==100=>A.disabled;0;};
do UI.buttonIn(10,0,off,${row(1)},true,"新增工单","")?;`,
    `${init("each i<21 {tickets[i] -> (i*23)%75;}\npick[0] -> 4;")}
when e.kind==Window.focusIn {pick[1] -> e.x;}
when e.kind==Window.focusOut {pick[1] -> 0;}
pick[0] -> UI.selectCell(20,7,3,3,pick[0],pick[1],e)?;
${action("i=pick[0];\nwhen tickets[i]<100 {tickets[i] -> tickets[i]+1;}")}`)
  if(!name.startsWith("Sparkline")){
    const kind=({BarChart:"bars",ChartPlotView:"area"})[name]??"line"
    return sample("近七日订单量","点击数据点后可修改当天订单量。未选中日期时修改整周。",
      "拖动平移，滚轮缩放，按 Home 复位。方向键浏览，空格选择。",
      `buffer series[228]:u32;
buffer days[7]:u32;
buffer daily[7]:i64;
buffer picked[7]:u32;
buffer rows[48]:u32;
buffer scratch[96];
buffer state[2]:u32;`,
      `plot=UI.chartAxes(edit scratch,20,box,series,4)?;
do UI.chartSeries(edit series,days,plot,P.${kind},s.accent,s.text,false)?;
do UI.chartCategories(30,plot,series,days,"一\\n二\\n三\\n四\\n五\\n六\\n日",rows)?;
do UI.chartCursor(40,plot,"选择订单日期，方向键浏览，空格选择")?;
do UI.chartTip(edit scratch,edit series,41,plot)?;
when state[1]==0 {do UI.primary(10,UI.row(bar,2,0)?,"每天 +5")?;}
when state[1]!=0 {do UI.primary(10,UI.row(bar,2,0)?,"当天 +5")?;}
do UI.button(11,UI.row(bar,2,1)?,"复位视图")?;`,
      `when e.state==0 {
    each i<7 {days[i]->i+1;}
    do Chart.reset(edit series)?;
    do List.filter(edit rows,"一\\n二\\n三\\n四\\n五\\n六\\n日","")?;
    daily[0]->32;daily[1]->49;daily[2]->41;daily[3]->72;
    daily[4]->55;daily[5]->63;daily[6]->88;
}
when e.kind==Window.focusIn {state[0]->e.x;}
when e.kind==Window.focusOut and state[0]==e.x {state[0]->0;}
do UI.chartInput(edit series,days,40,state[0],false,e)?;
state[1]->Chart.selection(series,edit picked)?;
when UI.clicked(e,11) {do Chart.resetView(edit series)?;}
limit:=i64(100);
each i<7 {
    when UI.clicked(e,10) and (state[1]==0 or days[i]==picked[0]) and daily[i]<=99995 {
        daily[i]->daily[i]+5;
    }
    when daily[i]>limit {limit->(daily[i]+19)/20*20;}
}
timing=Chart.Timing(360,0,25,Anim.outCubic);
do Chart.sync(edit series,days,daily,i64(0),limit,true,timing,Motion.elapsed())?;`)
  }
  return sample("近七日订单量","让图形与读数共用同一份每日数据。",
    "拖动图表定位日期，也可以用按钮和方向键切换。",
    "buffer daily[7]:u32;\nbuffer day[2]:u32;\nbuffer grab[1]:u32;",
    `i=day[0];
g=box;
do UI.series(g,P.sparkline,daily,100,i,s.accent,s.secondary)?;
do UI.chartCursor(20,g,"选择日期")?;
${number("daily[i]",row(0))}
${button("下一天",10,row(1))}`,
    `${init(set("daily",[32,49,41,72,55,63,88])+"\nday[0] -> 3;")}
when e.kind==Window.focusIn {day[1] -> e.x;}
when e.kind==Window.focusOut {day[1] -> 0;}
day[0] -> UI.selectPoint(edit grab,20,P.sparkline,7,day[0],day[1],e)?;
${change("day",7)}`)
}

export function shapes(name){
  const b="b=L.Box(box.x+(box.width-112)/2,box.y+(box.height-112)/2,112,112);"
  if(/Bitmap|Image/.test(name))return sample("像素画",
    "像素按行存放。图像保留原始宽高比，使用文字描述内容。",
    "切换背景色和山峰颜色，复用同一块图像内存。",
    "buffer pixels[144]:u32;\nbuffer state[1]:u32;",
    `${landscape}
do UI.scaledImage(20,area,pixels,16,false,"山间风景")?;
${button("切换昼夜")}`,toggle("state"))
  if(/FontIcon/.test(name))return sample("收藏标记",
    "通过宿主字体绘制星形符号，并居中对齐。",
    "选择收藏时改变符号和颜色，同时更新按钮的选中状态。",
    "buffer state[1]:u32;",
    `icons="☆★";
pos=state[0]*3;
ink={state[0]==0=>s.secondary;s.accent;};
do UI.labelIn(20,0,A.label,A.centered,box,64,ink,icons[pos..pos+3])?;
do UI.toggleButton(10,bar,state[0]!=0,"收藏")?;`,toggle("state"))
  if(/Icon/.test(name)){
    const points=[12,1,15,8,23,9,17,15,19,23,12,19,5,23,7,15,1,9,9,8,12,1]
    return sample("矢量收藏标记","在 24 × 24 的坐标系中定义路径，等比缩放到图标区域。",
      "同一路径同时支持描边和实心图标。",
      "buffer star[22]:u32;\nbuffer scaled[22]:u32;\nbuffer edges[11]:u32;\nbuffer state[1]:u32;",
      `${b}
ink={state[0]==0=>s.secondary;s.accent;};
do UI.pathIcon(edit scaled,edit edges,20,b,star,24,ink,state[0]!=0,
    "收藏星标")?;
do UI.toggleButton(10,bar,state[0]!=0,"收藏")?;`,
      `${init(set("star",points))}
${toggle("state")}`)
  }
  if(name==="Path")return sample("贝塞尔曲线","沿二次贝塞尔曲线等距取参数，连接相邻的采样点。",
    "移动控制点，对比两条曲线的弯曲方向。",
    "buffer state[1]:u32;\nbuffer path[6]:u32;",
    `${b}
cy=state[0]*104+4;
path[0] -> 4;path[1] -> 56;
path[2] -> 56;path[3] -> cy;
path[4] -> 108;path[5] -> 56;
do UI.bezier(b,path,24,5,s.accent)?;
do UI.rounded(b.x+52,b.y+cy-4,8,8,4,s.secondary)?;
${button("移动控制点")}`,toggle("state"))
  if(name==="Polygon"||name==="Polyline"){
    const filled=name==="Polygon"
    return sample(filled?"多边形填充":"绘制折线",
      "按顺序写入六个顶点，坐标相对于绘图区域的左上角。",
      filled?"切换填充，外轮廓保持不变。":"连接首尾顶点，切换开放和闭合路径。",
      "buffer state[1]:u32;\nbuffer path[12]:u32;"+(filled?"\nbuffer edges[6]:u32;":""),
      `${b}
${filled?`when state[0]==0 {
    do UI.polygon(edit edges,b,path,(s.accent&0xffffff)|0x66000000)?;
}
`:""}do UI.polyline(b,path,${filled?"true":"state[0]!=0"},4,s.accent)?;
${button(filled?"切换填充":"切换闭合")}`,
      `${init(set("path",[56,4,100,30,100,82,56,108,12,82,12,30]))}
${toggle("state")}`)
  }
  const art=name==="Ellipse"?"do UI.ellipse(b,color)?;":
    name==="Rectangle"?"do UI.rounded(b.x,b.y,b.width,b.height,16,color)?;":
    "do UI.roundLine(b.x+4,b.y+96,b.x+108,b.y+12,6,color)?;"
  return sample("图形配色","对齐绘图区域，使用当前主题的颜色。",
    "点击按钮，在强调色和次要文字色之间切换。",
    "buffer state[1]:u32;",
    `${b}
color={state[0]==0=>s.accent;s.secondary;};
${art}
${button("切换颜色")}`,toggle("state"))
}

export function effect(name){
  const type=({TypewriterEffect:"typewriter",WaveBounceEffect:"waveBounce",PulsingBlurTextEffect:"pulseBlur",FadeInEffect:"fade",RiseSettleEffect:"riseSettle"})[name]??"stagger"
  return sample("欢迎标题动效","按进度更新标题，结束后停止请求新帧。","处理时钟事件，并遵循系统的减弱动画设置。",
    "buffer clock[5]:u32;\nbuffer motion[1]:u32;",
    `p=Anim.progress(clock,Anim.smooth)?;
do UI.animatedText(20,box,"欢迎回来",24,FX.${type},p,motion[0]!=0)?;
when clock[4]==Anim.playing {do UI.request()?;}
${button("重新播放")}`,
    `reduced=Theme.reduced(e.flags);
motion[0] -> e.flags&Window.reducedMotion;
when e.state==0 or UI.clicked(e,10) {
    do Anim.start(edit clock,900,1,false,reduced)?;
}
when e.kind==Window.tick {
    do Anim.advance(edit clock,e.x,reduced)?;
}`)
}

export function graphic(name){
  if(name.startsWith("MapView")||name==="MapScaleBar")return sample("本地配送路线","绘制本地投影坐标，按视口边界裁剪路线。","拖动平移，滚轮、加减键和按钮缩放，Home 回到全图。",
    "buffer position[3]:u32;\nbuffer capture[6]:u32;\nbuffer route[8]:u32;",
    `c=Maps.camera(position[0],position[1],position[2])?;
do UI.mapInput(20,box,"地图")?;
${set("route",[16500,32100,26000,20200,33100,34800,45600,27400])}
do UI.mapRoute(box,c,route,2,s.accent)?;
do UI.markers(box,c,route,2,5,s.secondary,s.accent)?;
scale=Maps.scale(box,c,100)?;
do UI.rect(box.x,box.y+box.height-4,scale.width,3,s.text)?;
${button("缩小",10,row(0))}
${button("放大",11,row(1))}`,
    `when e.state==0 {
    position[0] -> 32768;position[1] -> 32768;position[2] -> 1;
}
when e.kind==Window.action and (e.x==10 or e.x==11) {
    level=E.step(position[2],0,8,1,e.x==10)?;
    position[2] -> level;
}
c=Maps.camera(position[0],position[1],position[2])?;
m=Maps.update(edit capture,box,c,e,true,true)?;
position[0] -> m.x;position[1] -> m.y;position[2] -> m.zoom;`)
  if(name.startsWith("Geographic"))return sample("门店订单密度",
    "用本地投影坐标和订单数按格累加热度。","缩放后重新分箱，高热度区域使用强调色。",
    "buffer stores[36]:u32;\nbuffer cells[64]:u32;\nbuffer zoom[1]:u32;",
    `view=S.view(32000,32000,zoom[0])?;
do UI.geographicHeatmap(edit cells,box,8,view,stores,s.track,s.accent)?;
${button("切换地图缩放")}`,
    `when e.state==0 {
    each i<12 {
        stores[3*i] -> 12000+i*3650;
        stores[3*i+1] -> 13500+(i*11347)%37000;
        stores[3*i+2] -> 20+i*7;
    }
}
${change("zoom",3)}`)
  if(name.startsWith("MiniMap"))return sample("门店缩略图","在全图上标出放大后可见的区域。",
    "平移中心点或改变缩放级别时同步移动视口。",
    "buffer state[2]:u32;\nbuffer points[8]:u32;",
    `view=S.view(22000+state[0]*6800,32000,state[1]+1)?;
do UI.miniMap(box,view,points)?;
${button("移动中心",10,row(0),false)}
${button("缩放",11,row(1))}`,
    `${init(set("points",[15400,32200,27600,22000,32600,36200,45600,27400]))}
${change("state",4)}
${action("state[1] -> (state[1]+1)%3;",11)}`)
  if(name==="NetworkGraph")return sample("站点连接","拖动站点时同步更新与它相连的线路。",
    "记录抓取的节点并限制移动范围。单击按钮可切换重点站点。",
    "buffer xy[10]:u32;\nbuffer edges[12]:u32;\nbuffer grab[5]:u32;\nbuffer current[1]:u32;",
    `do UI.network(box,xy,edges,12,current[0])?;
${button("下个站点")}`,
    `${init(set("xy",[100,400,350,100,410,820,700,420,900,750])+"\n"+set("edges",[0,1,0,2,1,3,2,3,2,4,3,4]))}
i=Diag.drag(edit xy,edit grab,box,e,12)?;
when i!=Diag.none {current[0] -> i;}
${change("current",5)}`)
  if(name==="Viewport3D")return sample("旋转线框","用顶点和边定义立方体，按当前角度投影到画布。",
    "顺时针或逆时针旋转，角度始终落在 0 至 359 度内。",
    "buffer xyz[24]:u32;\nbuffer edges[24]:u32;\nbuffer angle[1]:u32;",
    `do UI.viewport3D(box,xyz,edges,angle[0],s.accent)?;
${button("向左转",10,row(0),false)}
${button("向右转",11,row(1))}`,
    `when e.state==0 {
    angle[0] -> 30;
    each i<8 {
        xyz[3*i] -> 200+1600*((i^(i>>1))&1);
        xyz[3*i+1] -> 200+1600*(i/4);
        xyz[3*i+2] -> 200+1600*(i/2%2);
        edges[2*i] -> i;
        edges[2*i+1] -> 4*(i/4)+(i+1)%4;
    }
    each k<4 {
        edges[16+2*k] -> k;
        edges[17+2*k] -> k+4;
    }
}
${action("angle[0] -> (angle[0]+345)%360;")}
${action("angle[0] -> (angle[0]+15)%360;",11)}`)
  if(name==="SankeyDiagram")return sample("出库流向","把两座仓库的出货量按目的地划分。线带越宽，货量越大。",
    "调整两地配额，保持出库总量不变。",
    "buffer links[12]:u32;\nbuffer sizes[12]:u32;\nbuffer colors[2]:u32;\nbuffer ratio[1]:u32;",
    `colors[0] -> s.accent;
colors[1] -> 0xff9978de;
${set("links",[0,0,"ratio[0]",0,1,"60-ratio[0]",1,0,12,1,1,28])}
do UI.sankey(edit sizes,box,2,2,links,colors,s.secondary)?;
${number("sizes[2]",row(0))}
${button("调拨十件",10,row(1))}`,
    `${init("ratio[0] -> 30;")}
${action("ratio[0] -> ratio[0]%50+10;")}`)
  if(name==="MermaidDiagram")return sample("订单流程图","用 Mermaid 描述分支和汇合，解析后按依赖关系排版。",
    "点击节点，或使用方向键沿有向边前进和返回。",
    `source="flowchart TD\\nA[下单] --> B[复核] --> D[出库]; A-->C[备货]; C-->D";
buffer nodes[32]:u32;
buffer edges[8]:u32;
buffer work[8]:u32;
buffer state[2]:u32;`,
    `g=Flow.parse(edit nodes,edit edges,source)?;
do UI.mermaid(edit work,20,box,nodes,edges,source,g,state[0])?;
${button("回到起点")}`,
    `when e.kind==Window.action and e.x>=20 and e.x<24 {state[0] -> e.x-20;}
when e.kind==Window.focusIn {state[1] -> e.x;}
when e.kind==Window.focusOut {state[1] -> 0;}
when e.kind==Window.keyDown and state[1]>=20 and state[1]<24 {
    g=Flow.parse(edit nodes,edit edges,source)?;
    state[0] -> Flow.follow(edges,g,state[0],e.x)?;
}
${action("state[0] -> 0;")}`)
  return sample("订单流转路径","从连接关系计算节点层级，同一个模型可横排或竖排。",
    "单击流程节点改变进度，切换方向时保留当前节点。",
    `buffer ranks[6]:u32;
buffer edges[4]:u32;
buffer state[2]:u32;
steps="下单打包发货";`,
    `vertical=state[1]==0;
depth=Diag.layers(edit ranks,3,edges)?;
each i<2 {
    a=Diag.node(box,ranks[0..3],depth,i,vertical)?;
    z=Diag.node(box,ranks[0..3],depth,i+1,vertical)?;
    do UI.connector(a,z,vertical,s.secondary)?;
}
each i<3 {
    b=Diag.node(box,ranks[0..3],depth,i,vertical)?;
    do UI.toggleButton(20+i,b,state[0]==i,steps[i*6..i*6+6])?;
}
${button("切换排布方向")}`,
    `${init(set("edges",[0,1,1,2]))}
when e.kind==Window.action and e.x>=20 and e.x<23 {state[0] -> e.x-20;}
${action("state[1] -> state[1]^1;")}`)
}
