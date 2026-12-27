import {landscape, row, line, button, status, action, init, set, sample, toggle} from "./kit.mjs"

export function layout(name){
  if(name==="Canvas")return sample("仓库取货点标注","在画布上使用相对坐标绘制取货点。","点击地图更新标记，窗口缩放后保留相对位置。",
    "buffer mark[2]:u32;",
    `do UI.plotGrid(box,5,5,s.track)?;
viewport=L.intersect(box,L.inset(box,8)?)?;
x=viewport.x+viewport.width*mark[0]/1000;
y=viewport.y+viewport.height*mark[1]/1000;
do UI.rounded(x-8,y-8,16,16,8,s.accent)?;
${button("标记居中")}`,
    `when e.state==0 or UI.clicked(e,10) {
    mark[0] -> 500;
    mark[1] -> 500;
}
when e.kind==Window.pointerDown and L.contains(box,e.x,e.y) {
    mark[0] -> (e.x-box.x)*1000/box.width;
    mark[1] -> (e.y-box.y)*1000/box.height;
}`)
  if(name==="Expander"||name==="GroupBox")return sample("订单详情分组","展开地址栏时在同组中显示收件信息。",
    "根据展开状态同步更新方向标志和可访问性属性。",
    "buffer expanded[1]:u32;",
    `h={expanded[0]!=0=>148;64;};
group=L.Box(box.x,box.y,box.width,h);
do UI.panel(group,12,s.border,s.control)?;
head=L.Box(group.x+8,group.y+8,group.width-16,48);
do UI.expander(10,head,expanded[0]!=0,"收件信息")?;
when expanded[0]!=0 {
    ${status('"收件地址为杭州"',"L.Box(box.x+12,box.y+68,box.width-24,52)")}
}`,toggle("expanded"))
  if(name==="Border")return sample("购物清单",
    "面板用单独的描边与填充色，图标标识已完成的事项。","勾选后更新状态与边框颜色。",
    "buffer bought[1]:u32;",
    `card=L.Box(box.x,box.y,box.width,72);
color={bought[0]!=0=>s.accent;s.border;};
do UI.panel(card,14,color,s.control)?;
mark=L.Box(card.x+16,card.y+24,24,24);
when bought[0]!=0 {do UI.icon(mark,W.check,color)?;}
when bought[0]==0 {
    do UI.rounded(mark.x+8,mark.y+8,8,8,4,s.secondary)?;
}
do UI.label(20,A.label,L.Box(card.x+52,card.y,card.width-64,72),16,
    s.text,"信封与邮票")?;
do UI.checkBox(10,bar,bought[0]==1,"已购买")?;`,
    toggle("bought"))
  if(name==="ViewBox")return sample("海报适配","在外框内按 16 比 9 等比适配，或铺满可用空间。",
    "切换拉伸方式时使用原始宽高比重新计算。",
    "buffer stretch[1]:u32;",
    `do UI.panel(box,12,s.border,s.base)?;
b=Z.fit(box,1600,900,stretch[0]!=0)?;
do UI.rounded(b.x,b.y,b.width,b.height,10,s.control)?;
do UI.plotGrid(b,3,4,s.track)?;
${status('"16 × 9"',"b")}
do UI.toggleButton(10,bar,stretch[0]!=0,"拉伸铺满")?;`,toggle("stretch"))
  if(name==="DockPanel")return sample("邮件布局","先停靠顶部栏和侧边栏，余下空间留给正文。",
    "切换侧边栏的停靠方向，按原顺序重新分配空间。",
    "buffer edges[2]:u32;\nbuffer spans[2]:u32;\nbuffer boxes[12]:u32;",
    `edges[0] -> CT.top;
spans[0] -> 44;
spans[1] -> 76;
do CT.dock(edit boxes,box,edges,spans,8)?;
each i<3 {
    child=CT.child(boxes,i)?;
    do UI.panel(child,8,s.border,s.control)?;
}
${status('"收件箱"',"CT.child(boxes,0)?",30)}
${status('"目录"',"CT.child(boxes,1)?",31)}
${status('"正文"',"CT.child(boxes,2)?",32)}
${button("切换停靠方向")}`,action("edges[1] -> edges[1]^1;"))
  if(/^(Grid|FlexPanel)$/.test(name))
    return sample("弹性分栏","固定标题高度，左右栏按起始宽度、边界和增长比例分配余量。",
      "切换布局时优先分配空间给右侧，标题始终跨两列。",
      "buffer defs[10]:u32;\nbuffer widths[2]:u32;\nbuffer heights[2]:u32;\nbuffer state[1]:u32;",
      `do CT.define(edit defs,0,104,84,220,1,1)?;
do CT.star(edit defs,1,104,520,1+3*state[0])?;
do CT.flex(edit widths,defs,box.width,8)?;
heights[0] -> 44;
heights[1] -> box.height-52;
head=CT.grid(box,widths,heights,0,0,2,1,8,8)?;
do UI.panel(head,9,s.border,s.control)?;
${status('"可用宽度"',"head",30)}
each i<2 {
    b=CT.grid(box,widths,heights,i,1,1,1,8,8)?;
    do UI.panel(b,9,s.border,s.control)?;
    n=Convert.formatInto(edit digits,widths[i])?;
    do UI.labelIn(20+i,0,A.label,A.centered,b,16,s.accent,digits[0..n])?;
}
${button("调整增长比例")}`,toggle("state"))
  if(/^(WrapPanel|StackPanel|UniformGrid)$/.test(name)){
    const wrap=name==="WrapPanel",stack=name==="StackPanel"
    return sample(wrap?"换行排列":stack?"阅读顺序":"相册网格",
      wrap?"改变条目宽度后，可用空间不足时自动换行。":stack?"按相同间距排列各个分区。":"均匀分配每格尺寸，最后一列处理像素余量。",
      wrap?"调节每个色块的目标宽度。":stack?"在水平和垂直排列间切换。":"在单列和双列之间切换。",
      "buffer compact[1]:u32;",
      `each i<${wrap?6:4} {
    ${wrap?`tile=L.wrap(box,76+compact[0]*29,54,i,6)?;`:stack?`tile={compact[0]!=0=>L.row(box,4,i,6)?;L.column(box,4,i,6)?;};`:`cols=1+compact[0];
    tile=L.grid(box,cols,4/cols,i,6)?;`}
    do UI.panel(tile,8,s.border,s.control)?;
    n=Convert.formatInto(edit digits,i+1)?;
    do UI.labelIn(20+i,0,A.label,A.centered,tile,16,s.text,digits[0..n])?;
}
${button(wrap?"切换宽度":stack?"切换方向":"切换列数")}`,toggle("compact"))
  }
  throw Error("Unknown layout "+name)
}

function inlineObject(){
  return sample("正文中的订阅按钮","在正文旁为控件预留位置，后续段落恢复整行宽度。",
    "把控件移到另一侧时继续保留订阅状态。",
    "buffer state[2]:u32;",
    `right=state[0]==0;
slot=RD.float(box,92,48,10,right,0)?;
text=RD.float(box,92,48,10,right,1)?;
nextLine=RD.float(box,92,48,10,right,2)?;
do UI.labelIn(20,0,A.heading,A.bold,text,17,s.text,"设计周刊")?;
do UI.toggleButton(10,slot,state[1]!=0,"订阅")?;
when state[1]==0 {${status('"每周五分享一篇设计笔记"',"nextLine")}}
when state[1]!=0 {${status('"已订阅每周五的设计笔记"',"nextLine")}}
${button("调整图文位置",11)}`,
    `${action("state[1] -> state[1]^1;")}
${toggle("state",11)}`)
}

function reading(name){
  if(name==="Figure"||name==="FloatingFigure")return inlineObject()
  if(name==="PrintDocument"||name==="PageSequence"||name==="PrintPage")return sample("固定页面排版",
    "每一页都使用 300 × 400 坐标系，页面适配和控件缩放分开计算。",
    "切换单页和对页，标题、正文和注脚与原页边距保持相同比例。",
    "buffer state[1]:u32;",
    `pages=state[0]+1;
each i<pages {
    sheet=RD.sheet(box,300,400,pages,i,10)?;
    do UI.panel(sheet,8,s.border,s.control)?;
    head=RD.fixed(sheet,300,400,L.Box(16,24,268,60))?;
    do UI.labelIn(20+i,0,A.heading,A.bold|A.centered,head,14,s.text,
        "本月纪要")?;
    each k<5 {
        line=RD.fixed(sheet,300,400,L.Box(30,120+32*k,240-14*k,10))?;
        do UI.rect(line.x,line.y,line.width,line.height,s.track)?;
    }
    foot=RD.fixed(sheet,300,400,L.Box(80,330,140,54))?;
    n=Convert.formatInto(edit digits,i+1)?;
    do UI.labelIn(30+i,0,A.label,A.centered,foot,13,s.secondary,
        digits[0..n])?;
}
${button("切换对页")}`,toggle("state"))
  const src="第一章　抵达\n清晨，渡船缓缓驶入港湾。码头的灯刚刚熄灭。\n\n沿着岸边往东走，穿过两排梧桐，就是旧书店。老板正在门口拆开第一包新书。\n\n第二章　来信\n柜台上放着一封蓝色的信。信封背面画了一只很小的船。\n\n窗外又传来了汽笛声。"
  if(name==="ScrollDocument")return sample("滚动阅读《港湾来信》",
    "只绘制可见行，记录首行的字节位置。改字号或宽度后从同一段继续阅读。",
    "用滚轮、触摸或滚动条浏览，聚焦滚动条后按方向键、Home 或 End。",
    `text=${JSON.stringify(src+"\n\n第三章　启程\n读完最后一行，我把信放回口袋。下一个港口就在海平线的另一端。")};
buffer starts[192]:u32;
buffer scroll[10]:u32;
buffer state[2]:u32;`,
    `pt=16+state[0]*4;
area=L.inset(box,4)?;
do UI.scrollDocument(edit starts,edit scroll,20,area,text,pt,"阅读位置")?;
${button("返回开头",10,row(0),false)}
do UI.toggleButton(11,${row(1)},state[0]!=0,"大字")?;`,
    `when e.kind==Window.focusIn {state[1] -> e.x;}
when e.kind==Window.focusOut {state[1] -> 0;}
do UI.documentInput(edit scroll,20,e,state[1])?;
${action("do RD.seek(edit scroll,0)?;")}
${toggle("state",11)}`)
  return sample("港湾来信","根据当前字号和可用宽度按字素换行，使用可见行数分页。",
    "调节字号时回到第一页，缩放窗口时限制当前页的位置。",
    `text=${JSON.stringify(src)};
buffer starts[192]:u32;
buffer state[3]:u32;`,
    `area=L.inset(box,8)?;
pt=16+state[0]*4;
// 汉字占两列，给行尾标点留一个字的空间。
total=RD.wrap(edit starts,text,2*(area.width/pt-1))?;
count=area.height/(pt+10);
page=L.constrain(state[1],0,(total-1)/count)?;
do UI.document(20,area,text,starts[0..total],page*count,pt,0)?;
back={page==0=>A.disabled;0;};
more={(page+1)*count>=total=>A.disabled;0;};
do UI.pageButtonIn(10,0,back,${row(0,3)},false,"上一页")?;
do UI.toggleButton(11,${row(1,3)},state[0]!=0,"大字")?;
do UI.pageButtonIn(12,0,more,${row(2,3)},true,"下一页")?;
state[1] -> page;
state[2] -> (total-1)/count;`,
    `when UI.clicked(e,11) {
    state[0] -> state[0]^1;
    state[1] -> 0;
}
when UI.clicked(e,10) or e.kind==Window.scroll and e.y>=2147483648 {
    when state[1]!=0 {state[1] -> state[1]-1;}
}
when UI.clicked(e,12) or e.kind==Window.scroll and e.y<2147483648 {
    when state[1]<state[2] {state[1] -> state[1]+1;}
}`)
}

export function document(name,markdown){
  if(markdown){
    const src=({
      MarkdownQuote:"> 发布前请备份文件",
      MarkdownRule:"## 本周进度\n---\n已完成校验",
      MarkdownList:"- 修复预览\n- 优化排版",
      MarkdownListItem:"1. 选择文件\n2. 开始校验",
      MarkdownFootnote:"[^1]: 校验使用本地版本。",
      MarkdownHeading:"## 发布说明",
      MarkdownParagraph:"**更新**  本次优化了排版。"
    })[name]??"# 更新说明\n- 修复预览\n- 优化排版"
    if(/^MarkdownCode/.test(name))return sample("代码片段",
      "将 JAL 源码交给代码块绘制，窄屏自动按显示宽度换行。",
      "切换语法着色，文字和字号保持不变。",
      "buffer state[1]:u32;\nbuffer styles[512];",
      `source="main noalloc = 6 * 7;";
night=(s.base&255)<128;
do UI.codeBlock(edit styles,20,box,source,0,16,night,state[0]==0)?;
do UI.toggleButton(10,bar,state[0]==0,"语法着色")?;`,toggle("state"))
    if(/^MarkdownTable/.test(name))return sample("库存明细",
      "按表头确定列数，转义的竖线按普通文字显示。",
      "补货时只改数据行，下一行从上一行的实际高度开始。",
      "buffer state[1]:u32;\nbuffer cell[64];\nbuffer pens[64];",
      `header="| 品名 | 规格 | 库存 |";
n={state[0]==0=>Memory.copy(edit pens,"钢笔 | 细尖 | 18")?;
    Memory.copy(edit pens,"钢笔 | 细尖 | 30")?;};
cols=MD.columns(header);
head=UI.tableRow(edit cell,20,box,header,cols,0,15,true)?;
body=L.Box(box.x,box.y+head.height,box.width,box.height-head.height);
first=UI.tableRow(edit cell,30,body,pens[0..n],cols,0,15,false)?;
row=L.Box(body.x,body.y+first.height,body.width,body.height-first.height);
do UI.tableRow(edit cell,40,row,"墨水 | 蓝\\\\|黑 | 12",cols,0,15,false)?;
do UI.toggleButton(10,bar,state[0]==1,"补货 12 支钢笔")?;`,toggle("state"))
    if(name==="MarkdownDiagram")return sample("发布流程","解析 Mermaid 源码并绘制连接。","切换当前阶段，不改变源码。",
      "buffer stage[1]:u32;\nbuffer nodes[32]:u32;\nbuffer links[8]:u32;\nbuffer ranks[8]:u32;",
      `source="flowchart TD; A[草稿]-->B[发布]";
do UI.flowchart(edit nodes,edit links,edit ranks,20,box,source,
    stage[0])?;
${button("切换阶段")}`,toggle("stage"))
    if(name==="MarkdownImage")return sample("本地图片","传入本地像素与图片的替代文本。","切换配色，无需请求外部资源。",
      "buffer state[1]:u32;\nbuffer pixels[144]:u32;",
      `${landscape}
do UI.markdownImage(20,area,"![山间风景](local)",pixels,16)?;
${button("切换昼夜")}`,toggle("state"))
    return sample("发布说明预览","先建立块索引，再使用页面大小排版。","切换字号后从第一页重新排版。",
      "buffer zoom[1]:u32;\nbuffer blocks[48]:u32;\nbuffer links[12]:u32;\nbuffer runs[512];",
      `text=${JSON.stringify(src)};
count=MD.index(edit blocks,text)?;
page=UI.markdown(edit runs,edit links,20,box,text,blocks[0..count*4],0,
    0,16+zoom[0]*4,(s.text&255)>(s.base&255))?;
${button("切换大字模式")}`,toggle("zoom"))
  }
  return reading(name)
}

export function typography(name){
  if(name==="Mnemonic")return sample("按钮助记键",
    "一个下划线标出助记字符，两个下划线显示为一个普通下划线。",
    "切换提示时保留原文，位置由字符宽度计算。",
    "buffer visible[1]:u32;\nbuffer title[128];",
    `do UI.mnemonic(edit title,20,box,"另存为 _A（A__1）",18,visible[0]!=0)?;
${button("切换助记提示")}`,toggle("visible"))
  if(/LineBreak|Paragraph|Section/.test(name))return reading(name)
  const style={Bold:"bold",Italic:"italic",Underline:"underline",Span:"highlight",TextRun:"code"}[name]
  return sample("海报标题预览","编辑标题后使用当前文字样式重新绘制。",
    "保留输入的实际字节数，允许清空标题。",
    "buffer headline[4096];\nbuffer size[1]:u32;",
    `title=headline[0..size[0]];
do UI.textBox(10,bar,"海报标题",title)?;
when size[0]>0 {
    ${style?`width=Rich.measure(title,24,Rich.${style},box.width)?;
    w=L.constrain(width.width,1,box.width)?;
    area=L.Box(box.x+(box.width-w)/2,box.y+box.height/2-19,w,38);
    do UI.span(20,area,title,24,Rich.${style},s.text)?;`:`do UI.labelIn(20,0,A.label,A.centered,box,24,s.text,title)?;`}
}`,
    `${init('size[0] -> Memory.copy(edit headline,"周末市集")?;')}
when UI.changed(e,10) {
    size[0] -> UI.readText(e,edit headline)?;
}`)
}
