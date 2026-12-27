import {row, button, status, number, action, init, set, sample} from "./kit.mjs"

function folderSelector(){
  return sample("选择存放目录","先画下拉按钮，最后绘制树形弹层。选中项保留原始目录编号。",
    "左右键展开或收起，按 Enter 提交叶节点。Esc 保留之前的选择。",
    `names="产品\\n海报\\n网页\\n研发\\n界面\\n后端";
buffer items[19]:u32;
buffer parents[6]:u32;
buffer expanded[6]:u32;
buffer rows[6]:u32;
buffer levels[6]:u32;
buffer scratch[24];
buffer grab[1]:u32;
buffer state[6]:u32;

cursor() noalloc = TS.Cursor(state[0],state[1],state[2],
    state[3],state[4],0);`,
    `c=cursor();
anchor=L.Box(box.x,box.y,box.width,40);
do UI.treeSelector(10,anchor,names,items,c,"选择目录")?;
when c.selected==TV.none {
    ${status('"尚未指定目录"',"bar")}
}
when c.selected!=TV.none {
    ${status('"已设为默认存放目录"',"L.Box(box.x,box.y+72,box.width,56)",60,"s.secondary")}
    ${button("清除选择",40,"bar",false)}
}
do UI.treePopup(edit scratch,edit rows,edit levels,10,box,parents,
    expanded,names,items,4,c,"存放目录")?;`,
    `when e.state==0 {
    do List.filter(edit items,names,"")?;
    parents[1] -> 1;parents[2] -> 1;
    parents[4] -> 4;parents[5] -> 4;
    expanded[0] -> 1;
    state[2] -> TV.none;
    true=>0;
}
when e.kind==Window.focusIn {state[5] -> e.x;}
when e.kind==Window.focusOut {state[5] -> 0;}
v=UI.treeSelectorInput(edit expanded,edit rows,edit levels,edit grab,
    10,parents,4,cursor(),e,state[5])?;
state[0] -> v.first;
state[1] -> v.row;
state[2] -> v.selected;
state[3] -> v.opened;
state[4] -> v.focus;
when UI.clicked(e,40) {
    state[2] -> TV.none;
    state[4] -> 10;
}`)
}

function fileTree(name){
  const json=name.startsWith("Json"),grid=name.startsWith("TreeDataGrid")
  const model=json?JSON.stringify(JSON.stringify({project:"示例",bin:["debug","release"]})):JSON.stringify("项目\n界面\n首页\n详情\n测试")
  const draw=grid?`v=DG.View(state[0],state[1],0,state[2],0);
do UI.treeDataGrid(edit scratch,10,box,box.width*60/100,
    DG.Table(5,1,32,4),cells,parents,open,rows[0..n],levels,src,
    names,kinds,widths,v,false,"","模块")?;`:`v=TV.View(state[0],state[1],state[2],0);
do UI.treeView(edit scratch,10,box,parents,open,rows[0..n],levels,src,
    names,4,v,"${json?"JSON":"项目文件"}")?;`
  return sample(json?"展开 JSON 文档":grid?"项目用时":"项目文件树",
    json?"解析对象与数组，从源文本读取标签，只显示已展开的节点。":
      grid?"按原行号把左侧目录与右侧工时关联。":"按父子关系展开目录，只创建当前可见的节点。",
    "用左右方向键展开或收起节点。按定位按钮会自动展开通往目标的路径。",
    `src=${model};
buffer parents[5]:u32;
buffer open[5]:u32;
buffer rows[5]:u32;
buffer levels[5]:u32;
buffer names[16]:u32;
buffer scratch[192];
buffer state[4]:u32;${grid?`
buffer cells[192];
buffer kinds[1]:u32;
buffer widths[1]:u32;`:""}`,
    `n=TV.flatten(edit rows,edit levels,parents,open)?;
${draw}
${button(json?"定位 release":"定位详情",40)}`,
    `when e.state==0 {
    ${json?`do JT.index(edit scratch,edit names,edit parents,src)?;`:`do List.filter(edit names,src,"")?;
    parents[1] -> 1;
    parents[2] -> 2;
    parents[3] -> 2;
    parents[4] -> 1;`}
    open[0] -> 1;${grid?`
    do DG.load(edit cells,32,1,"工时\\n12\\n9\\n4\\n5\\n3")?;
    widths[0] -> 100;`:""}
    true=>0;
}
when e.kind==Window.focusIn {state[3] -> e.x;}
when e.kind==Window.focusOut {state[3] -> 0;}
target=${json?4:3};
when UI.clicked(e,40) {
    do TV.expandTo(edit open,parents,target)?;
    n=TV.flatten(edit rows,edit levels,parents,open)?;
    pos=TV.select(rows[0..n],parents,0,target,4)?;
    state[0] -> pos.first;
    state[1] -> pos.row;
    state[2] -> 11+(target-pos.first);
    true=>0;
}
total=TV.flatten(edit rows,edit levels,parents,open)?;
${grid?`v=DG.View(state[0],state[1],0,0,0);
r=UI.treeDataGridInput(edit open,10,DG.Table(5,1,32,4),parents,
    rows[0..total],kinds,v,e,state[3],false)?;`:`v=TV.View(state[0],state[1],0,0);
r=UI.treeViewInput(edit open,10,parents,rows[0..total],4,v,e,
    state[3])?;`}
state[0] -> r.first;
state[1] -> r.row;
state[2] -> r.focus;
when ${grid?"r.action==TG.expanded":"r.changed==2"} {
    count=TV.flatten(edit rows,edit levels,parents,open)?;
    result=TV.select(rows[0..count],parents,r.first,r.row,4)?;
    state[0] -> result.first;
    state[2] -> 11+TV.position(rows[0..count],result.row)-result.first;
}`)
}

function propertyGrid(){
  return sample("标题属性","用数字、开关、枚举和十六进制颜色修改标题预览。",
    "输入不完整时保留草稿和旧值。直接改正，或按 Esc 还原。",
    `options="靠左\\n居中";
buffer index[7]:u32;
buffer cells[320];
buffer kinds[4]:u32;
buffer rows[4]:u32;
buffer state[5]:u32;
buffer draft[4096];`,
    `v=PG.View(0,state[0],0);
do UI.propertyGrid(10,box,cells,32,kinds,rows,v,draft[0..state[1]],
    state[2]!=0,"标题属性")?;
when state[2]!=0 {
    help=L.Box(box.x,box.y+162,box.width,30);
    do UI.fieldError(28,12+state[0]*2,help,W.errorInk(s),13,
        "请输入 12 至 24 或有效颜色值")?;
}
when state[3]==0 {
    pt=Convert.parseU32(cells[97..97+cells[96]])?;
    color=CP.parseHex(cells[289..289+cells[288]])?;
    align={state[4]!=0=>A.centered;0;};
    do UI.labelIn(30,0,A.label,align|A.bold,bar,pt,color,"每周简报")?;
}`,
    `when e.state==0 {
    do DG.load(edit cells,32,2,"属性\\t值\\n字号\\t18\\n显示\\t1\\n位置\\t靠左\\n颜色\\t#279989")?;
    kinds[0] -> PG.number;
    kinds[1] -> PG.check;
    kinds[2] -> PG.choice;
    kinds[3] -> PG.color;
    do List.filter(edit index,options,"")?;
    do PG.filter(edit rows,cells,32,4,"")?;
    true=>0;
}
when e.kind==Window.keyDown and e.x==27 {state[2] -> 0;}
when e.kind==Window.changed and (e.x==12 or e.x==18) {
    i=(e.x-12)/2;
    state[0] -> i;
    state[1] -> UI.readText(e,edit draft)?;
    result=PG.set(edit cells,32,kinds,i,draft[0..state[1]],12,24)
        catch err=>0xffffffff;
    rejected={result==0xffffffff=>1;0;};
    state[2] -> rejected;
}
when UI.clicked(e,14) {
    state[3] -> state[3]^1;
    when state[3]!=0 {do PG.set(edit cells,32,kinds,1,"0",0,0)?;}
    when state[3]==0 {do PG.set(edit cells,32,kinds,1,"1",0,0)?;}
}
when UI.clicked(e,16) {
    state[4] -> state[4]^1;
    do PG.choose(edit cells,32,kinds,2,options,index,state[4])?;
}`)
}

function editColumns(){
  return sample("配送清单","单击单元格或按 F2 编辑收件人，配送列提供两种选择，详情打开当前行的说明。",
    "回车提交，Esc 撤销。排序只更新显示顺序，所有操作仍使用原记录编号。",
    `buffer cells[576];
buffer rows[2]:u32;
buffer tmp[2]:u32;
buffer kinds[3]:u32;
buffer widths[3]:u32;
buffer ui[8]:u32;
buffer draft[4096];`,
    `v=DG.View(0,ui[0],ui[1],ui[2],0);
do UI.dataGrid(10,box,DG.Table(2,3,64,2),cells,rows,kinds,widths,v,
    ui[4],ui[5]==1,draft[0..ui[6]],"配送清单")?;
when ui[5]==2 {
    focus={ui[2]==40=>A.focus;0;};
    do UI.buttonIn(40,0,focus,${row(0)},true,"到店","")?;
    ${button("快递",41,row(1),false)}
}
when ui[5]==3 {
    when ui[0]==0 {${status('"订单 021 已备货"',"bar")}}
    when ui[0]==1 {${status('"订单 022 待备货"',"bar")}}
}
when ui[5]==1 {
    when ui[6]==0 or ui[6]>=64 {
        ${status('"姓名限 1 至 63 字节"',"bar",60,"W.errorInk(s)")}
    }
    when ui[6]>0 and ui[6]<64 {${status('"输入姓名，回车确认"',"bar",60,"s.secondary")}}
}`,
    `when e.state==0 {
    data="姓名\\t配送\\t单号\\n文雅\\t快递\\t021\\n林江\\t到店\\t022";
    do DG.load(edit cells,64,3,data)?;
    do DG.identity(edit rows,2)?;
    kinds[1] -> DG.choice;
    kinds[2] -> DG.link;
    each i<3 {widths[i] -> 1;}
    true=>0;
}
t=DG.Table(2,3,64,2);
ui[2] -> 0;
when e.kind==Window.focusIn {ui[3] -> e.x;}
when e.kind==Window.focusOut {ui[3] -> 0;}
when e.kind==Window.changed {
    ui[6] -> UI.readText(e,edit draft)?;
    true=>0;
}
when ui[5]==2 and e.kind==Window.action and e.x>=40 {
    when e.x==40 {do DG.set(edit cells,t,ui[0],1,DG.choice,"到店")?;}
    when e.x==41 {do DG.set(edit cells,t,ui[0],1,DG.choice,"快递")?;}
    ui[5] -> 0;
    ui[2] -> ui[7];
    true=>0;
}
v=DG.View(0,ui[0],ui[1],0,0);
r=UI.dataGridInput(10,t,rows,kinds,v,e,ui[3],ui[5]==1)?;
when r.action==DG.idle {
    when e.kind==Window.keyDown and e.x==27 {ui[5] -> 0;}
    true=>0;
}
ui[0] -> r.row;
ui[1] -> r.column;
ui[2] -> r.focus;
ui[5] -> 0;
when r.action==DG.sortColumn {
    key=r.column+1;
    desc=ui[4]==key;
    do DG.sort(edit rows,edit tmp,cells,t,r.column,false,desc)?;
    nextSort={desc=>key|DG.descending;key;};
    ui[4] -> nextSort;
}
when r.action==DG.editText {
    ui[5] -> 1;
    ui[6] -> DG.readInto(edit draft,cells,t,r.row,0)?;
}
when r.action==DG.commit {
    when ui[6]==0 or ui[6]>=64 {ui[5] -> 1;true=>0;}
    do DG.set(edit cells,t,r.row,0,DG.text,draft[0..ui[6]])?;
}
when r.action==DG.choose {ui[5] -> 2;ui[7] -> r.focus;ui[2] -> 40;}
when r.action==DG.follow {ui[5] -> 3;}`)
}

function editableRow(){
  return sample("物料详情","每行由行号、物料名与自绘库存条组成。下方显示当前物料的存量。",
    "单元格和行号共用记录索引。选中时同时更新详情区域。",
    `items="铅笔橡皮纸张";
buffer stock[3]:u32;
buffer state[1]:u32;`,
    `each i<3 {
    row=L.column(box,3,i,6)?;
    id=10+i*3;
    key=L.Box(row.x,row.y,50,row.height);
    name=L.Box(row.x+52,row.y,88,row.height);
    qty=L.Box(row.x+142,row.y,row.width-142,row.height);
    bits={state[0]==i=>A.selected;0;};
    edge={bits!=0=>s.accent;s.border;};
    do UI.panel(row,8,edge,s.control)?;
    n=Convert.formatInto(edit digits,i+1)?;
    do UI.gridCellIn(id,0,bits,key,DG.number,digits[0..n],false,0,false,
        "")?;
    do UI.gridCellIn(id+1,0,bits,name,DG.readOnly,items[i*6..i*6+6],false,
        0,false,"")?;
    line=L.Box(qty.x+6,qty.y+(qty.height-6)/2,qty.width-18,6);
    do UI.progressBar(id+2,line,stock[i],100,"库存","")?;
}
${number("stock[state[0]]","bar",60,"s.accent")}`,
    `${init(set("stock",[82,62,36]))}
when e.kind==Window.action and e.x>=10 and e.x<19 {
    state[0] -> (e.x-10)/3;
}`)
}

export function table(name){
  if(name.startsWith("TreeDataGrid"))return fileTree(name)
  if(/DataGrid(Text|ComboBox|Hyperlink)Column/.test(name))return editColumns()
  if(/DataGrid(Cell|Row|RowHeader)$/.test(name))return editableRow()
  if(name.startsWith("PropertyGrid"))return propertyGrid()
  if(name==="DataGrid")return sample("物料复核",
    "点表头排序，横拖表头换列，拖动分界调整列宽。勾选已核对的物料。",
    "方向键移动，空格切换复核。按住 Shift 点击表头可追加排序。",
    `buffer grid[1280]:u32;
buffer cells[384];
buffer groups[1024]:u32;
buffer skin[16]:u32;
buffer scratch[1280];
buffer order[16]:u32;
items() noalloc=DG.Table(3,3,32,3);
setup()? noalloc = {
    do Grid.init(edit grid,items(),3)?;
    do DG.load(edit cells,32,3,"物料\\t数量\\t复核\\n铅笔\\t24\\t0\\n信封\\t12\\t1\\n纸张\\t56\\t0")?;
    each i<3 {
        kind={i==0=>Grid.text;i==1=>Grid.number;Grid.check;};
        lock={i==2=>0;Grid.readOnly;};
        opts=Grid.sortable|Grid.movable|Grid.resizable|lock;
        weight={i==0=>4;3;};
        do Grid.configure(edit grid,i,Grid.Column(kind,opts,Grid.star,weight,66,240))?;
    }
    grid[Grid.gutter]->32;
    0;
}`,
    `do UI.gridView(edit grid,edit groups,edit skin,edit scratch,cells,100,box,48,"物料复核")?;
count:=0;
each r<3 {
    when cells[Grid.at(grid,r,2)+1]=='1' {count->count+1;}
}
caption="已复核 0 / 3";
n=Memory.copy(edit scratch,caption)?;
scratch["已复核 ".size]->48+count;
do UI.status(60,bar,scratch[0..n])?;`,
    `when e.state==0 {do setup()?;}
do Pan.layout(edit grid,box)?;
cmd=Sheet.input(edit grid,cells,e,box,100)?;
when cmd.kind==Gesture.sort {
    do Sort.cycle(edit grid,cmd.column,(cmd.mods&1)!=0)?;
}
when cmd.kind==Keys.toggle and cmd.column==2 {
    do DG.flip(edit cells,items(),cmd.row,cmd.column)?;
}
when cmd.kind==Gesture.sort or cmd.kind==Keys.toggle {
    do Sort.apply(edit grid,edit order,cells,groups[0..0],false)?;
}`)
  if(["DataGridCheckBoxColumn","DataGridColumnDragIndicator","DataGridDropLocationIndicator","DataGridColumnHeader","GridViewColumnHeader"].includes(name))return sample("物料复核",
    "拖动列上方的圆点调整顺序，单击表头排序，点复核列打勾。",
    "行、列各自保留来源索引，排序换列后仍能操作原记录。",
    `buffer cells[384];
buffer rows[3]:u32;
buffer temp[3]:u32;
buffer widths[3]:u32;
buffer kinds[3]:u32;
buffer columns[3]:u32;
buffer grip[3]:u32;
buffer state[5]:u32;`,
    `band=L.Box(box.x,box.y,box.width,32);
each i<3 {
    b=Z.track(band,widths,i,0,false)?;
    x=b.x+b.width/2;
    each k<3 {
        do UI.rounded(x-8+6*k,b.y+14,4,4,2,s.secondary)?;
    }
    when grip[0]==i+1 {do UI.columnIndicator(b,s.accent,true,false)?;}
    when grip[0]!=0 and grip[1]==i {
        do UI.columnIndicator(b,s.accent,false,grip[0]<=i)?;
    }
}
body=L.Box(box.x,box.y+32,box.width,box.height-32);
v=DG.View(0,state[0],state[1],state[2],0);
do UI.gridColumns(10,body,DG.Table(3,3,32,3),cells,rows,kinds,widths,
    columns,v,state[3],false,"","复核表")?;
do UI.labelIn(40,0,A.label,A.centered,bar,14,s.secondary,
    "拖动手柄换列，单击表头排序")?;`,
    `when e.state==0 {
    data="物料\\t数量\\t复核\\n铅笔\\t12\\t0\\n信封\\t8\\t1\\n纸张\\t120\\t0";
    do DG.load(edit cells,32,3,data)?;
    do DG.identity(edit rows,3)?;
    do DG.identity(edit columns,3)?;
    each i<3 {widths[i] -> 1;}
    kinds[0] -> DG.readOnly;
    kinds[1] -> DG.number;
    kinds[2] -> DG.check;
    true=>0;
}
move=DG.dragColumn(edit grip,e,L.Box(box.x,box.y,box.width,32),widths)?;
when move.commit==1 {
    do DG.moveColumn(edit columns,edit widths,move.from,move.to)?;
}
when e.kind==Window.focusIn {state[4] -> e.x;}
when e.kind==Window.focusOut {state[4] -> 0;}
t=DG.Table(3,3,32,3);
v=DG.View(0,state[0],state[1],0,0);
a=UI.updateColumns(10,t,rows,kinds,columns,v,e,state[4],false)?;
state[0] -> a.row;
state[1] -> a.column;
state[2] -> a.focus;
when a.action==DG.toggle {do DG.flip(edit cells,t,a.row,a.column)?;}
when a.action==DG.sortColumn {
    key=a.column+1;
    down=state[3]==key;
    do DG.sort(edit rows,edit temp,cells,t,a.column,a.column==1,down)?;
    sortKey={down=>key|DG.descending;key;};
    state[3] -> sortKey;
}`)
  return sample("库存盘点","表头和商品行使用同一套列宽。",
    "选择商品时突出显示整行。","buffer selected[1]:u32;",
    `do UI.table(box,2,2,selected[0])?;
${status('"商品"',"V.cell(box,2,2,0,0)?",40)}
${status('"库存"',"V.cell(box,2,2,1,0)?",41)}
each i<2 {
    ink={selected[0]==i=>s.onAccent;s.text;};
    mark={selected[0]==i=>A.selected;0;};
    flags=A.centered|A.selectable|mark;
    name=V.cell(box,2,2,0,i+1)?;
    stock=V.cell(box,2,2,1,i+1)?;
    do UI.addIn(20+i,0,A.button,flags,name)?;
    when i==0 {
        do UI.emit(20,16,ink,"铅笔","")?;
        ${status('"12"',"stock",30,"ink")}
    }
    when i==1 {
        do UI.emit(21,16,ink,"笔记本","")?;
        ${status('"42"',"stock",31,"ink")}
    }
}`,
    `when e.kind==Window.action and (e.x==20 or e.x==21) {
    selected[0] -> e.x-20;
}`)
}

function dockTabs(){
  return sample("工作区面板","把编辑和预览放在两块区域。拖动左侧手柄时高亮目标。",
    "松手时转移标签，关闭标签后可以重置布局。用键盘激活手柄也可转移。",
    `names="编辑\\n预览";
buffer order[2]:u32;
buffer owners[2]:u32;
buffer active[2]:u32;
buffer index[7]:u32;
buffer tabs[2]:u32;
buffer drag[4]:u32;
buffer areas[8]:u32;
buffer hint[2]:u32;`,
    `each i<2 {
    pane=L.column(box,2,i,8)?;
    p=i*4;
    areas[p] -> pane.x;
    areas[p+1] -> pane.y;
    areas[p+2] -> pane.width;
    areas[p+3] -> pane.height;
    do UI.panel(pane,9,s.border,s.base)?;
    n=DK.tabs(edit tabs,order,owners,i)?;
    head=L.Box(pane.x+4,pane.y+4,pane.width-8,38);
    do UI.dockStrip(10+i*10,head,names,index,tabs[0..n],0,active[i],0,
        "标签","关闭","移到另一区")?;
    body=L.Box(head.x,pane.y+44,head.width,pane.height-48);
    when n==0 {${status('"可停靠到此处"',"body","40+i","s.secondary")}}
    when active[i]==0 {${status('"# 每周简报"',"body","40+i")}}
    when active[i]==1 {${status('"每周简报"',"body","40+i","s.accent")}}
    when hint[0]==i+1 {do UI.dockIndicator(pane,hint[1],4)?;}
}
${button("重置布局",30)}`,
    `when e.state==0 or UI.clicked(e,30) {
    do DK.init(edit order,edit owners,edit active)?;
    do DK.transfer(edit order,edit owners,edit active,1,1,DK.none)?;
    do List.filter(edit index,names,"")?;
    hint[0] -> 0;
    drag[0] -> 0;
    true=>0;
}
each k<2 {
    i=owners[k];
    when i!=DK.none {
        id=11+i*10+3*k;
        do UI.grab(edit drag,id+2,k,e)?;
        when e.kind==Window.action {
            when e.x==id {active[i] -> k;}
            when e.x==id+1 or e.x==id+2 {
                target={e.x==id+1=>DK.none;1-i;};
                do DK.transfer(edit order,edit owners,edit active,k,target,DK.none)?;
            }
        }
    }
}
r=DK.drag(edit drag,e,areas)?;
hint[0] -> 0;
when r.pane!=DK.none {
    when r.commit==1 {
        do DK.transfer(edit order,edit owners,edit active,r.item,r.pane,DK.none)?;
        true=>0;
    }
    hint[0] -> r.pane+1;
    hint[1] -> r.zone;
}`)
}

export function swipe(){
  return sample("待办事项","向左短滑显示操作，继续滑动可直接完成。下方按钮也可以展开操作。",
    "撤销后可重新操作。按 Alt 加左方向键展开，按 Enter 完成。",
    `buffer session[64]:u32;
buffer lanes[16]:u32;
buffer actions[10]:u32;
buffer task[2]:u32;
card(b:L.Box) noalloc=L.Box(b.x,b.y+b.height/2-36,b.width,72);`,
    `b=card(box);
when task[0]!=0 {
    do UI.status(60,b,"已完成整理周报")?;
    do UI.primary(12,bar,"撤销完成")?;
    true=>0;
}
face=Item.Face(s.accent,s.onAccent,0,0,s.track,0,9,3,14,A.bold,Item.middle,Item.above,W.check);
do UI.swipeCommand(14,actions,0,session,lanes,b,false,Swipe.parallax,face,"完成",lanes[0..0],0)?;
z=UI.layer(session,b,false)?;
expanded=session[0]==Swipe.opened or session[0]==Swipe.opening;
when z.width!=0 {
    do UI.beginSwipe(z)?;
    do UI.panel(b,10,s.border,s.control)?;
    do UI.endSwipe()?;
    inset=b.width-z.width;
    title=L.Box(b.x+inset,b.y+8,z.width,30);
    hint=L.Box(b.x+inset,b.y+38,z.width,24);
    do UI.swipeLabelIn(60,0,A.centered|A.bold,title,z,16,s.text,"整理周报")?;
    do UI.swipeLabelIn(61,0,A.centered,hint,z,13,s.secondary,"向左滑动完成")?;
}
when expanded {do UI.toggleButton(10,bar,true,"收起操作")?;}
when !expanded {do UI.toggleButton(10,bar,false,"显示操作")?;}`,
    `when e.state==0 {
    do Session.bind(edit session,1)?;
    a=Item.Action(11,Swipe.left,1,0,Item.primary|Item.allowFull,Item.collapse);
    do Item.put(edit actions,0,a,Item.size(88,88))?;
    do Item.configure(edit lanes,actions,Swipe.left,Swipe.full,168)?;
}
when e.kind==Window.focusIn {task[1]->e.x;}
when e.kind==Window.focusOut {task[1]->0;}
when UI.clicked(e,12) {
    task[0]->0;
    true=>0;
}
task[0]!=0=>0;
quiet=Motion.reduced();
b=card(box);
when UI.clicked(e,10) {
    do Swipe.toggle(edit session,lanes,Swipe.left,quiet)?;
    true=>0;
}
bar=L.Box(box.x,box.y+box.height+12,box.width,40);
Motion.contact()==1 and Motion.pointer(bar) or e.kind==Window.pointerDown and L.contains(bar,e.x,e.y)=>0;
events=Session.update(edit session,actions,lanes,b,e,false,true,false,task[1]==10,Swipe.gesture())?;
when (events&(Session.longPress|Session.contextMenu))!=0 {
    do Swipe.open(edit session,lanes,Swipe.left,quiet)?;
}
when (events&Session.invoked)!=0 {
    job=Session.job(session)?;
    do Session.finish(edit session,job.token,0,true)?;
    task[0]->1;
}`)
}

function pageHistory(){
  return sample("订单流程","每次打开新页面写入访问历史。切换时按系统偏好减少动画。",
    "后退和前进沿用浏览历史。后退后打开新页面会改写前进路径。",
    "buffer journal[10]:u32;\nbuffer track[5]:u32;\nbuffer state[2]:u32;",
    `stage=UI.transition(box,track,state[1]!=0)?;
do UI.panel(stage,14,s.border,s.control)?;
when state[0]==0 {${status('"01　确认商品"',"stage")}}
when state[0]==1 {${status('"02　选择地址"',"stage")}}
when state[0]==2 {${status('"03　核对订单"',"stage")}}
a={journal[0]==0=>A.disabled;0;};
b={journal[0]+1>=journal[1]=>A.disabled;0;};
do UI.buttonIn(10,0,a,${row(0,3)},false,"后退","")?;
do UI.buttonIn(11,0,b,${row(1,3)},false,"前进","")?;
${button("下一步",12,row(2,3))}`,
    `when e.state==0 {
    do Nav.open(edit journal,0)?;
    do Anim.start(edit track,220,1,false,true)?;
    true=>0;
}
reduce=Theme.reduced(e.flags);
when e.kind==Window.tick {do Anim.advance(edit track,e.x,reduce)?;}
when e.kind==Window.action and UI.accepts(e.x)? {
    state[1] -> 0;
    when e.x==10 {
        r=Nav.back(edit journal,0)?;
        state[0] -> r.pageId;
        state[1] -> 1;
    }
    when e.x==11 {state[0] -> Nav.forward(edit journal)?;}
    when e.x==12 {state[0] -> Nav.open(edit journal,(state[0]+1)%3)?;}
    do Anim.start(edit track,220,1,false,reduce)?;
}`)
}

function strip(vertical){
  return sample(vertical?"店铺导航":"店铺选项卡",
    vertical?"导航包含组名、条目和分隔线。":"选项卡与内容共享同一个页码。",
    "点击或按方向键切页，跳过不可选条目。",
    `labels=${JSON.stringify(vertical?"店铺\n概览\n订单\n分隔\n设置":"概览\n订单\n设置")};
buffer rows[16]:u32;
buffer modes[${vertical?5:3}]:u32;
buffer state[3]:u32;`,
    `do UI.navigation(10,${vertical?"box":"bar"},labels,rows,modes,
        state[0],state[2],${vertical},"店铺管理")?;
${["店铺概览","最近订单","通知偏好"].map((t,k)=>`when state[0]==${vertical?[1,2,4][k]:k} {
    ${status(JSON.stringify(t),vertical?"bar":"box")}
}`).join("\n")}`,
    `when e.state==0 {
    do List.filter(edit rows,labels,"")?;
    ${vertical?`modes[0] -> Nav.header;
    modes[3] -> Nav.separator;
    state[0] -> 1;
    `:""}true=>0;
}
when e.kind==Window.focusIn {state[1] -> e.x;}
when e.kind==Window.focusOut {state[1] -> 0;}
r=UI.navigationInput(10,modes,state[0],state[1],${vertical},e)?;
state[0] -> r.index;
state[2] -> r.focus;`)
}

export function navigation(group,name){
  if(/Split|ResizeGrip/.test(name))return sample("编辑器分栏","用同一个分隔位置绘制文件树、手柄和正文。","拖动时限制最小宽度，松手后保留分栏比例。",
    "buffer ratio[2]:u32;\nbuffer drag[3]:u32;",
    `w=(box.width-14)*ratio[0]/1000;
sidebar=CT.split(box,w,14,false,CT.first)?;
handle=CT.split(box,w,14,false,CT.handle)?;
body=CT.split(box,w,14,false,CT.second)?;
do UI.panel(sidebar,8,s.border,s.control)?;
${status('"目录"',"sidebar",55)}
do UI.splitter(11,handle,false,drag[0]!=0,"分隔位置")?;
${status('"正文"',"body")}
${button("重置分栏")}`,
    `when e.state==0 or UI.clicked(e,10) {
    ratio[0] -> 350;
    drag[0] -> 0;
    true=>0;
}
when e.kind==Window.focusIn {ratio[1] -> e.x;}
when e.kind==Window.focusOut {ratio[1] -> 0;}
length=box.width-14;
w=length*ratio[0]/1000;
target=CT.resize(edit drag,e,box,w,14,64,72,false,ratio[1]==11,12)?;
ratio[0] -> (target*1000+length-1)/length;`)
  if(group==="Dock")return dockTabs()
  if(name.startsWith("TreeSelector"))return folderSelector()
  if(group==="Tree")return fileTree(name)
  if(["ListBox","ListBoxItem","ListView","ListViewItem"].includes(name))return sample("选择参与评审的团队",
    "每个原始条目保留一个选择标记，只在视口内创建行。",
    "单击切换选中，Shift 连选。可切换为 Ctrl 多选模式。",
    `teams="交互设计\\n图形渲染\\n移动研发\\n工具开发\\n质量验证\\n文档与本地化";
buffer rows[19]:u32;
buffer marks[6]:u32;
buffer state[6]:u32;`,
    `v=List.Cursor(state[0],state[1],state[2],1,state[3],0);
do UI.multiListBox(10,box,teams,rows,marks,4,v,"团队","没有结果")?;
back={v.first==0=>A.disabled;0;};
more={v.first+4>=List.count(rows)?=>A.disabled;0;};
do UI.pageButtonIn(33,0,back,L.Box(bar.x+bar.width-78,bar.y,36,40),
    false,"上一页")?;
do UI.pageButtonIn(34,0,more,L.Box(bar.x+bar.width-36,bar.y,36,40),
    true,"下一页")?;
n=Convert.formatInto(edit digits,List.selectedCount(marks))?;
do UI.labelIn(30,0,A.label,A.centered,L.Box(bar.x,bar.y,34,40),14,
    s.secondary,"已选")?;
do UI.labelIn(31,0,A.status,A.centered|A.bold,
    L.Box(bar.x+34,bar.y,24,40),16,s.accent,digits[0..n])?;
mode=L.Box(bar.x+62,bar.y,100,40);
do UI.toggleButton(32,mode,state[5]==1,"Ctrl 多选")?;`,
    `when e.state==0 {
    do List.filter(edit rows,teams,"")?;
    state[2] -> List.none;
    true=>0;
}
when e.kind==Window.focusIn {state[4] -> e.x;}
when e.kind==Window.focusOut {state[4] -> 0;}
when UI.clicked(e,32) {state[5] -> state[5]^1;}
when e.kind==Window.action and (e.x==33 or e.x==34) {
    state[0] -> 0;
    when e.x==34 {state[0] -> List.count(rows)?-4;}
    state[1] -> state[0];
}
c=List.Cursor(state[0],state[1],state[2],1,0,0);
nextView=UI.updateMany(edit marks,rows,10,4,c,e,state[4],state[5]==1)?;
state[0] -> nextView.first;
state[1] -> nextView.active;
state[2] -> nextView.selected;
state[3] -> nextView.focus;`)
  if(group==="List")return sample("物流状态筛选","用当前索引标识选中的条目。",
    "从操作编号计算索引，同步切换内容。","buffer active[1]:u32;",
    `i=active[0];
do UI.items(10,box,"待发货\\n运输中\\n已签收",A.item,i,0,3,false)?;
${["仓库正在打包","包裹已发出","包裹已送达"].map((t,k)=>`when i==${k} {
    ${status(JSON.stringify(t),"bar")}
}`).join("\n")}`,
    `when e.kind==Window.action and e.x>=10 and e.x<=12 {
    active[0] -> e.x-10;
}`)
  if(/^(Frame|Page|PageHistory|Transitioning)/.test(name))return pageHistory()
  return strip(name.startsWith("NavigationView"))
}
