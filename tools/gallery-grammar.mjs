// Authoring data only. pack-gallery embeds the same programs and prose in JAL.
export const entries=[]
let section
function add(term,title,meaning,practice,source,output,input=""){
  entries.push({section,term,title,meaning,practice,source:source+"\n",output:String(output),input})
}
const program=(body,defs="")=>(defs?defs+"\n":"")+"main = {\n    "+body.replaceAll("\n","\n    ")+"\n    0;\n}"
const calc=expr=>program("print "+expr+";")
const either=expr=>program('when '+expr+' { print "yes"; }')
const binding=program("price = 6;\nn := 2;\nn -> n + 1;\nprint price * n;")

section="程序结构"
add("main","程序入口","从 main 开始执行，最后的 u32 结果交给调用方。","把末尾的 0 改成 1，输出不变，退出码变为 1。",program('print "Hello, JAL";'),"Hello, JAL")
add("=","定义与绑定","给常量、函数或局部结果命名。方程也用单个等号连接两边。","price 是只读绑定。把单价 6 改成 8，结果会变成 24。",binding,18)
add(":=","声明可变值","给局部变量初值，并允许后续用箭头写回同类型的值。","把 n 的初值改成 4，观察最后用的是哪一个值。",binding,18)
add("->","更新与提交","先求右侧再写回。逗号连接的更新都读取同一批旧值。","拆成两条语句后，第二次读取 a 会得到新值。",program("a := 2;\nb := 5;\na -> b, b -> a;\nprint a * 10 + b;"),52)
add("=>","条件给出结果","左边是布尔条件。成立时，右侧成为当前定义的结果。","改成 cap(4)，提前返回的分支会被跳过。",program("print cap(12);","cap(x) = {\n    x > 9 => 9;\n    x;\n}"),9)
add("()","圆括号","包围形参或调用实参，也可以改变表达式的求值顺序。","去掉 1 + 2 外的括号，结果会从 12 变成 9。",program("print twice((1 + 2) * 2);","twice(n) = n * 2;"),12)
add("{}","花括号","划分结果块或动作块。局部结果块结束后，外层继续执行。","x 在内部定义，外层能使用的是块交出的 n。",program("n = {\n    x = 6;\n    x * 7;\n};\nprint n;"),42)
add(";","语句结尾","分隔简单语句，换行不会补分号。块末的分号不会丢掉结果。","顶层单表达式定义后也要写分号。",program("print twice(3);","twice(x) = x + x;"),6)
add(",","并列项目","分隔实参、形参、字段、循环状态或同一批更新。","交换传入的 2 和 7，观察参数顺序的作用。",program("print pair(2, 7);","pair(a,b) = a * 10 + b;"),27)
add(":","类型标注","在名字后指定类型，也用于缓冲区元素和 le32 读写。","未标类型的普通函数参数默认使用 u32。",program("print double(21);","double(x:u32) = x + x;"),42)
add("[]","方括号","标记容量、索引、切片、循环初值和泛型实参。空下标可追加。","把索引 1 换成 0，读到的是第一个元素。",program("a[1] -> 42;\nprint a[1];","buffer a[2];"),42)
add(".","成员访问","从记录读取字段，或从模块、对象访问成员。小数点也用这个符号。","把 p.x 改为 p.y，输出变成 5。",program("p = Point(3,5);\nprint p.x;","record Point(x,y);"),3)
add("..","半开范围","包含起点，排除终点。既能描述切片，也能描述遍历范围。","把右端从 4 改为 3，结果变为 JA。",program('word = "XJAL!";\nwrite from word[1..4];'),"JAL")
add("//","行尾注释","从双斜线到行尾都不参与执行，字符串中的斜线仍是文字。","删去注释，程序的输出保持不变。",program("print 42; // 显示答案"),42)
add("_","标识符和数字分隔","名字可用 ASCII 字母、数字和下划线，首字符不能是数字。","数字之间的下划线只帮助阅读，去掉它不会改变值。",program("unit_price = 1_000;\nprint unit_price;"),1000)

section="判断与循环"
add("true","布尔真值","条件成立时执行 when 的动作。布尔值不能直接当整数使用。","换成 false，字母 A 就不会输出了。",program('when true { write "A"; }\nprint "B";'),"AB")
add("false","布尔假值","可用于初始化开关，或表示条件没有成立。","将 ready 改为 true，再看否定条件的结果。",program('ready = false;\nwhen !ready { print "wait"; }'),"wait")
add("when","条件动作","条件为真时执行块内动作，之后继续执行块外的语句。","把 7 改成 2，最后的 B 仍会输出。",program('n = 7;\nwhen n > 5 { write "A"; }\nwrite "B";'),"AB")
add("else","失败时的选择","在追加、复制或保持关系失败时给出另一条结果路径。","这里列表已满。把容量改成 2 后会返回 1。",program("print test();","list q[1];\ntest() = {\n    q[] -> 3;\n    q[] -> 4 else 0;\n    1;\n}"),0)
add("each","重复动作","each i < n 从 0 遍历到 n 之前，每轮执行一次动作块。","上限 4 对应 0、1、2、3。改成 5 再求和。",program("s := 0;\neach i < 4 { s -> s + i; }\nprint s;"),6)
add("in","遍历元素或区间","按顺序取出元素。写两个名字可同时取出从 0 开始的索引。","把 word 改成其他 ASCII 字符串，观察第 2 个字节。",program('word = "JAL";\neach i,c in word {\n    when i == 1 { write c; }\n}'),"A")
add("next","进入下一轮","用新的状态值重新计算当前定义。先检查终止条件。","依次跟踪 n 和 acc，直到 n 等于 0。",program("print total(4,0);","total(n,acc) = {\n    n == 0 => acc;\n    next n-1, acc+n;\n}"),10)
add("[i=0]","循环私有状态","函数参数之后的方括号给局部循环状态初值。调用者只传外部参数。","next 只更新 i，目标 n 在循环中保持不变。",program("print reach(4);","reach(n) [i=0] = {\n    i == n => i;\n    next i+1;\n}"),4)
add("stop","立即退出程序","在嵌套块或函数里结束整个程序，并交出退出码。","去掉提前结束的分支，最后的 B 才会执行。",'main = {\n    write "A";\n    true => stop 0;\n    write "B";\n    0;\n}',"A")
add("do","丢弃调用结果","执行一次有副作用的函数调用，明确忽略它的返回值。","程序会输出 A，函数的返回值 7 不会被打印。",program("do show();",'show() = { write "A"; 7; }'),"A")
for(const [op,title,expr,desc] of [
  ["==","相等","3 * 2 == 6","比较两边的值，结果是布尔值。写方程时用单个等号。"],
  ["!=","不相等","4 != 5","两侧不同为真。可比较数值或布尔值。"],
  ["<","小于","2 < 3","左值严格小于右值时为真。each 也用它指定上限。"],
  ["<=","小于或等于","3 <= 3","相等也成立，适合包含上限的判断。"],
  [">","大于","5 > 2","左值严格大于右值时为真。"],
  [">=","大于或等于","5 >= 5","包含下限，等于下限时也成立。"],
  ["!","逻辑取反","!false","一元操作，交换布尔真和假。"],
  ["and","逻辑与","3 > 0 and 3 < 5","两侧都成立才为真。左侧为假时跳过右侧。"],
  ["or","逻辑或","false or 2 == 2","任一条件成立就为真。左侧为真时跳过右侧。"]
])add(op,title,desc,"用括号包住整个条件，在前面加 !，观察输出。",either(expr),"yes")

section="算术与位运算"
for(const [op,title,expr,result,meaning,tip] of [
  ["+","加法","2 + 3 * 4",14,"计算两数之和，默认检查中间结果是否溢出。","先算乘法。给 2 + 3 加括号会得到 20。"],
  ["-","减法与负号","12 - 5 - 2",5,"同级减法从左向右算。放在数值前也可表示取负。","给 5 - 2 加括号，比较结果。"],
  ["*","乘法","6 * 7",42,"计算乘积。乘除和取余高于加减。","在 use 路径末尾，星号还表示引入公开成员。"],
  ["/","除法","17 / 5",3,"整数相除向零截断。可失败函数中整数除零返回错误 76。","要保留小数部分，先选择合适的浮点类型。"],
  ["%","余数","17 % 5",2,"取整数相除的余数，除数不能为零。","让递增的索引对 3 取余，可循环选择三项。"],
  ["+%","回绕加法","0xffff_ffff +% 1",0,"结果只保留目标整数位宽能容纳的低位。","u32 最大值再加一会回到零。普通加法会溢出。"],
  ["-%","回绕减法","0 -% 1","4294967295","在固定宽度里做减法。零减一可得到全一位模式。","用十六进制 0xffff_ffff 验证同一值。"],
  ["*%","回绕乘法","0x8000_0001 *% 2",2,"乘积超过整数宽度时丢弃高位。","把 2 改成 4，低 32 位变成 4。"],
  ["&","按位与","0b1100 & 0b1010",8,"对应位都为 1 时，结果位才为 1。","用 n & 1 提取最低位，判断奇偶。"],
  ["|","按位或","0b1100 | 0b1010",14,"对应位至少一个为 1 就保留 1。","用于合并标志。角色声明中也用它列出候选类型。"],
  ["^","异或与乘方","2 ^ 3",1,"普通整数表达式中按位异或，对应位不同才得 1。方程里表示乘方。","换成方程 ?x = 2^3; 再用 print x; 输出，结果为 8。"],
  ["<<","左移","3 << 2",12,"位向高位移动，低位补零。移动量按左值位宽取模。","对 u32 左移 32 位等同于移动 0 位。"],
  [">>","右移","20 >> 2",5,"位向低位移动。无符号右移从高位补零。","将十六进制 0x1234 右移 8 位，得到 0x12。"]
])add(op,title,meaning,tip,calc(expr),result)
add("优先级","从低到高","or、and、|、^、&、相等、大小比较、移位、加减、乘除余、一元。","二元运算同级从左结合。用括号明确你希望的顺序。",calc("1 << 2 + 1"),8)

section="类型与字面量"
add("bool","布尔类型","接收 true 或 false，比较和逻辑运算的结果也是 bool。","试着传入 1，编译器会要求你明确给出布尔值。",program('print count(true);',"count(on:bool) = {\n    on => 1;\n    0;\n}"),1)
for(const width of [8,16,32,64,128]){
  const mod=2n**BigInt(width)
  for(const signed of [false,true]){
    const type=(signed?"i":"u")+width
    const range=signed?(-mod/2n)+" 到 "+(mod/2n-1n):"0 到 "+(mod-1n)
    const v=signed?"-1":"42"
    const description=width<=32?"取值范围为 "+range+"。":signed?"最高位表示符号，-1 的位模式全为 1。":"可存放从 0 到 2 的 "+width+" 次方减 1 的整数。"
    const note=type==="u32"?"入口结果和未标注的普通参数使用这种机器字类型。":width>32?"用 bits(n, 1) 读取从低位数起的第二个 32 位字。":signed?"bits 显示补码。负一的所有有效位都是 1。":"把 42 换成 "+(mod-1n)+"，再尝试超过它的值。"
    add(type,(signed?"有符号":"无符号")+" "+width+" 位整数",description,note,
      type==="u32"?program("print same(42);","same(x:u32) = x;"):program("n = "+type+"("+v+");\nprint bits(n);"),signed?String((mod-1n)&0xffffffffn):"42")
  }
}
for(const [type,precision,hex] of [["f16","半","0x3c00"],["f32","单","0x3f800000"],["f64","双","0x3ff0000000000000"]]){
  add(type,precision+"精度浮点数","这里用浮点位模式表示 1，再转成可打印的整数。","用 "+type+".cast(1.5) 试试从浮点值转换，观察小数部分。",program("x = "+type+".fromBits("+hex+");\nprint u32.cast(x);"),1)
}
add("cast","按数值转换","写成目标类型.cast(表达式)。浮点转整数向零截断。","不能用转换来绕过目标范围检查，越界会失败。",calc("u32.cast(42.9)"),42)
add("bits","读取位模式","把数值的一个 32 位字作为 u32 读取，默认为最低位的字。","第二个实参必须是合法的字面量索引，最低字编号为 0。",program("n = u64(0x2_0000_0001);\nprint bits(n,1);"),2)
add("fromBits","从位模式构造","用整数位模式构造浮点值。它保留传入的位，包括负零。","与 cast 比较，理解解释同一组位和转换数值的区别。",calc("bits(f32.fromBits(0x80000000))"),"2147483648")
add("0b","二进制前缀","每位只能写 0 或 1。前缀也可写成 0B。","从右向左依次是 1、2、4、8 的权重。",calc("0b1010"),10)
add("0x","十六进制前缀","每位表示四个二进制位。A 到 F 表示 10 到 15。","前缀 0X 和大小写字母也可以使用。",calc("0x2A"),42)
add("e","科学计数法","浮点字面量里的 e 或 E 引出十进制指数，可带正负号。","把 2e2 改成 2e-1，转成整数时小数部分被截掉。",calc("u32.cast(2e2)"),200)
add("BigInt","任意精度整数","标准库里的大整数可存放超出定宽整数范围的值。","加法结果先转成十进制文本，再把有效字节写出来。",program("n = BigInt(21) + BigInt(21);\nk = Convert.formatBigIntInto(edit buf,n)?;\nwrite buf[0..k];","use Std.Convert;\nbuffer buf[32];"),42)
add("Decimal","十进制数","用标准库的十进制值表达精确的小数，适合按十进制计量。","直接传入十进制字面量，避免先舍入成二进制浮点数。",program("n = Decimal(0.1) + Decimal(0.2);\nk = Convert.formatDecimalInto(edit buf,n)?;\nwrite buf[0..k];","use Std.Convert;\nbuffer buf[32];"),"0.3")

section="文本与字节"
add('""',"双引号文本","双引号产生只读的 UTF-8 字节序列。长度不包含额外的零。","换成英文 A，比较一个汉字和一个 ASCII 字母的字节数。",program('s = "周";\nprint s.size;'),3)
add("''","单引号字节","单引号包围一个可打印的 ASCII 字节或一条字节转义。","用 print 看数值，用 write 看这个字节表示的字符。",calc("'A'"),65)
add("\\","转义起点","在引号内，反斜线让后面的字符按转义规则解读。","源码中的两个反斜线只会输出一个反斜线。",program('write "A\\\\B";'),"A\\B")
for(const [escape,title,value,intro] of [
  ["\\n","换行",10,"让下一段文字从下一行开始。"],
  ["\\r","回车",13,"回到行首。Windows 文本常把它与换行连用。"],
  ["\\t","水平制表",9,"在文本列之间插入一个制表字节。"],
  ["\\0","零字节",0,"零字节也是数据，和数字字符 0 的编码不同。"],
  ["\\'","单引号转义",39,"在单引号字节中写出单引号本身。"],
  ['\\"',"双引号转义",34,"在双引号文本中写出双引号本身。"],
  ["\\\\","反斜线转义",92,"表示一个真正的反斜线，常用于路径文字。"],
  ["\\xHH","十六进制转义",65,"把 HH 换成恰好两位十六进制数，指定一个字节。"]
])add(escape,title,intro,"下面打印字节的十进制数值，便于观察不可见字符。",calc("'"+(escape==="\\xHH"?"\\x41":escape)+"'"),value)
add("le","小端打包","紧挨双引号写 le，首个字节放在整数的最低八位。","可打包一至四个字节。A 的编码是 65，B 的编码是 66。",calc('le"AB"'),16961)
add("be","大端打包","紧挨双引号写 be，先出现的字节放在更高位。","对照 le 的结果，比较 A × 256 + B 与 B × 256 + A。",calc('be"AB"'),16706)
add("le32","按小端访问四字节","在下标后加 :le32，一次读写从该偏移开始的四个字节。","最低字节存放在起始偏移。要为四个字节都留出空间。",program("a[0:le32] -> 0x12345678;\nprint a[0];","buffer a[4];"),120)

section="输入与输出"
add("print","输出并换行","文本按 UTF-8 输出。u32 会先转成十进制数字，再换行。","把 print 换成 write，数值 65 会输出字母 A。",calc("65"),65)
add("write","写出原始内容","传入整数时输出低八位。传入文本时直接输出，不补换行。","连续写两个字节，观察它们怎样排在同一行。",program("write 65;\nwrite 66;"),"AB")
add("read","读取一个字节","每次消耗标准输入的一个字节。输入结束时返回 256。","输入 A 会读到 65。空输入时会读到 256。",program("c = read;\nprint c;"),65,"A")
const stream=program("n = read into a[0..4];\nwrite from a[0..n];","buffer a[4];")
add("into","指定写入范围","read into 尝试填满可写范围，返回实际读入的字节数。","copy 也用 into 指定目标。这里输入 JA，只写入两字节。",stream,"JA","JA")
add("from","指定输出范围","write from 只输出给出的字节范围，可接收只读切片。","用真实读取长度 n 作为右端，避免输出未使用的空间。",stream,"JAL","JAL")

section="存储与借用"
add("buffer","固定缓冲区","在顶层预留固定数量的元素。未标类型时每个元素占一字节。","下标从 0 开始，长度为 3 时最后一个合法下标是 2。",program("a[2] -> 42;\nprint a[2];","buffer a[3];"),42)
const list=program("nums[] -> 12;\nnums[] -> 30;\nprint nums[0]+nums[1];","list nums[4]:u32;")
add("list","可变长度列表","列表从空开始，空下标配合箭头追加。方括号内是容量。","省略容量可按需增长。容量固定时要处理追加失败。",list,42)
add("[] ->","追加元素","空下标把数据放在列表尾部，并使长度增加一。","有下标的写入会修改已有元素，不会自动扩展列表。",list,42)
add(".size","当前长度","查询序列的元素个数。文本按字节计数，列表还可以缩短。","把列表长度改成 0 可以清空列表，容量仍在。",program("q[] -> 7;\nprint q.size;","list q[4];"),1)
add(".limit","列表容量","可容纳的元素数。即使列表为空，也可查询已预留的容量。","追加一个元素后，长度变为 1，容量仍为 4。",program("q[] -> 7;\nprint q.limit;","list q[4];"),4)
add("snapshot","只读快照","保存独立副本，之后修改原列表不会影响快照中的元素。","快照可整体替换，不能单独改写其中一个元素。",program("q[] -> 7;\nundo -> copy q;\nq[0] -> 9;\nprint undo[0];","list q[2];\nsnapshot undo[2];"),7)
add("-> copy","整体替换","把源的有效内容和长度一起复制到目标。空间不足时可用 else 处理。","恢复后列表长度也是 1，第二次追加的值随之消失。",program("q[] -> 7;\nundo -> copy q;\nq[] -> 9;\nq -> copy undo else 75;\nprint q.size;","list q[2];\nsnapshot undo[2];"),1)
add("copy","复制到独立空间","copy 源 into 目标会写入已有范围。整体替换用目标 -> copy 源。","若只写 b = a，得到的是借用，不能靠它保留旧内容。",program("a[0] -> 8;\ncopy a into b;\na[0] -> 5;\nprint b[0];","buffer a[2];\nbuffer b[2];"),8)
add("[u8]","只读借用","参数只借用现有字节，不复制它们。借用期间避免冲突写入。","把函数参数换成切片，.size 就是这段切片的长度。",program('print count("JAL");',"count(s:[u8]) = s.size;"),3)
add("edit","显式修改","可写切片在定义和调用处都标出 edit。对象也用它提交变更。","传入 a 的一个子区间，函数内的 0 就对应切片起点。",program("do set(edit a[1..3]);\nprint a[1];","buffer a[3];\nset(edit dst:[u8]) = {\n    dst[0] -> 42;\n    0;\n}"),42)
add("noalloc","禁止动态分配","标注函数不能走需要动态分配的路径，编译器会检查调用链。","下面的列表预留了固定容量，追加不需要动态扩容。","list q[2];\nmain noalloc = {\n    q[] -> 8;\n    print q[0];\n    0;\n}",8)


section="函数与模块"
add("pure","纯计算","标记只依赖输入值的计算。对象方法可以调用这样的辅助函数。","试着在函数中输出文字，编译器会检查副作用。",program("print square(6);","square(x) pure = x * x;"),36)
add("record","记录","把多个具名字段组合成值。构造时按声明顺序提供参数。","交换两个字段的值，观察按字段名读取的结果。",program("p = Point(8,3);\nprint p.x - p.y;","record Point(x,y);"),5)
const geometry="module Geometry {\n    area(w,h) = w * h;\n}"
add("module","模块","把相关定义放在同一名字空间，用点号访问成员。","换一个模块名，并同步修改调用处的限定名。",program("print Geometry.area(6,7);",geometry),42)
add("use","引入定义","在声明区引入模块或指定成员。名字冲突时可以起别名。","项目模块可直接引入成员。标准库也支持 use Std.IO;。",program("print area(6,7);",geometry+"\nuse Geometry.area;"),42)
add("as","给名字起别名","导入时指定本地名字。联合编辑时也可给候选状态命名。","将 G 换成 Geo，并把两处名字一起改掉。",program("print G.area(6,7);",geometry+"\nuse Geometry as G;"),42)
add(".*","引入公开成员","放在导入路径末尾，在当前作用域使用该模块的公开成员。","只需要 area 时，也可以明确写出这个成员名。",program("print area(6,7);",geometry+"\nuse Geometry.*;"),42)
add("::","从根路径查找","在 use 后使用双冒号，从根路径解析标准库名字。","当项目定义了同名模块，绝对路径能明确导入来源。",program("n = Convert.formatInto(edit a,42)?;\nwrite from a[0..n];","use ::Std.Convert;\nbuffer a[8];"),42)
add("[T]","泛型模块","在模块名后声明类型形参，用具体类型实例化后再调用。","这里 T 是字节类型，函数仍用 .size 计算元素个数。",program('print Bytes.count("JAL");',"module Series[T] {\n    count(a:[T]) = a.size;\n}\nuse Series[u8] as Bytes;"),3)
add("Std","标准库根名称","use Std 允许通过模块短名访问标准库，实际依赖按引用加载。","下面显式传入可写字节范围，函数返回实际写入的长度。",program("n = Convert.formatInto(edit a,1234)?;\nprint n;","use Std;\nbuffer a[12];"),4)

section="失败与清理"
const checked="half(n)? = {\n    n % 2 != 0 => fail 41;\n    n / 2;\n}"
const recover=program("print half(5) catch code => code;",checked)
add("?","声明与传播失败","函数签名里的 ? 允许失败。调用后跟 ? 会把错误向外传递。","方程和 fit 中的 ?x 标出未知量。keep 中的 -> ? 表示反推。",program("print half(8)?;",checked),4)
add("fail","返回失败","用错误码结束可失败计算，让调用方选择传播或恢复。","把实参换成偶数 8，就会输出正常结果 4。",recover,41)
add("catch","恢复失败","紧跟可失败调用，用临时名字接收错误，并给出替代结果。","把箭头右侧换成 0，比较失败时的输出。",recover,41)
add("defer","退出作用域时清理","先记住参数，离开当前作用域时再调用。后登记的先执行。","比较正常执行顺序和退出顺序。stop 会直接结束程序。",program("defer mark(65);\ndefer mark(66);\nwrite 67;","mark(c) = { write c; 0; }"),"CBA")

section="关系与对象"
const stock="rule stock(free,held) = free + held;"
const reserve=program("free := 8;\nheld := 2;\nkeep stock(free -> ?, held -> 5) else 1;\nprint free;",stock)
add("rule","定义关系","为可反推的算式命名。这里总量由剩余数和已占用数相加得到。","先定义规则再使用。初始总量 10 要在修改后保持不变。",reserve,5)
add("fit","求一个未知量","在算式里用 ?名字 指定未知量，只有唯一可行时才进入分支。","把输入 13 换成 14，不能整除时会走末尾的结果。",program("print count(13);","count(n) = {\n    fit 4 + ?k * 3 == n => k;\n    0;\n}"),3)
add("?k","标记未知量","fit 里的问号后跟一个新名字。匹配成功时，右侧可以使用这个解。","把 42 改为 43，观察不能整除时返回的备用值。",program("print half(42);","half(n) = {\n    fit ?k * 2 == n => k;\n    0;\n}"),21)
add("-> ?","由关系反推","keep 中给一个位置写 -> ?，让编译器求出保持关系的值。","原来共有十份，预留五份后，应当还剩几份？",reserve,5)
add("keep","保持关系","以旧状态的关系值为目标，反推带问号的字段并一起更新。","把 held 改成 11，会触发 else，旧值不会被部分修改。",reserve,5)
add("next keep","保持关系后迭代","成功时把解出的新状态交给下一轮，失败时进入 else。","从 8 份开始每轮转移 2 份，直到剩余不足。",program("print move(8,0);",stock+"\nmove(free,held) = {\n    next keep stock(free -> ?, held -> held+2) else held;\n}"),8)
const tank="object Tank(level) {\n    left() = level;\n    take(n) -> {\n        level -> level - n;\n    }\n}"
add("object","对象与变更方法","对象用方法公开私有状态。普通调用变更方法得到一个候选值。","单独调用 t.take(2) 不会写回 t，提交要用 edit。",program("t = Tank(7);\nprint t.take(2).left();",tank),5)
add("self","当前对象","在方法里用 self 调用同一个对象的其他方法。","两次读取都发生在当前对象上，不需要额外传递接收者。",program("t = Box(6);\nprint t.twice();","object Box(n) {\n    value() = n;\n    twice() = self.value() * 2;\n}"),12)
add("edit 对象","提交变更","edit 会把变更结果写回可变对象。多个参与者可以联合提交。","对比普通调用的结果，检查 t 自身的剩余值。",program("t := Tank(7);\nedit t.take(2);\nprint t.left();",tank),5)
add("before","读取变更前的值","在共享检查或联合检查里读取旧值，用它限制允许的状态变化。","把参数换成 2，倒退的进度会触发错误 42。",program("t := Task(3);\nedit t.set(8)?;\nprint t.count();","object Task(done) {\n    edit {\n        done < before(done) => fail 42;\n    }\n    set(n)? -> { done -> n; }\n    count() = done;\n}"),8)
add("sum","联合编辑求和","keep sum(.方法()) 比较所有参与者在提交前后的总量。","把第二个 3 改成 2，两边总量不同会触发失败。",program("a := Box(9);\nb := Box(1);\nedit a.take(3), b.add(3) {\n    keep sum(.value()) else fail 42;\n}?;\nprint b.value();","object Box(n) {\n    value() = n;\n    take(x) -> { n -> n-x; }\n    add(x) -> { n -> n+x; }\n}"),4)
add("role","角色与共同方法","用竖线列出候选对象类型。角色值可调用它们共有的方法。","把 Fixed(7) 换成 Double(7)，同一调用将得到 14。",program("p = Price(Fixed(7));\nprint p.cost();","object Fixed(n) { cost() = n; }\nobject Double(n) { cost() = n * 2; }\nrole Price = Fixed | Double;"),7)


section="内置接口"
add("tcp","内置网络名称","tcp 用点号访问内置接口。loopback 是本机回环地址常量。","下面只比较常量。此示例不用网络，也不会打开端口。",either("tcp.loopback == 0x7f00_0001"),"yes")
add("tcp.loopback","回环地址","常量 0x7f00_0001 对应本机地址 127.0.0.1。","右移 24 位取出第一段地址。程序只对常量做运算。",calc("tcp.loopback >> 24"),127)
add("tcp.again","稍后重试","非阻塞操作暂时无法完成时可能返回这个值，要先判断再使用长度。","它与 tcp.error 不同。两者都不能直接作为切片边界。",calc("tcp.again"),4294967294)
add("tcp.error","操作失败","检查返回值是否为这个错误标记，再处理字节数或句柄。","用 0xffff_ffff 比较它的整数位模式。",calc("tcp.error"),4294967295)
add("tcp.readable","可读事件","传给 tcp.poll 的事件标记，用于等待数据、连接或输入结束。","这里只打印事件常量，不会实际等待连接。",calc("tcp.readable"),1)
add("tcp.writable","可写事件","传给 tcp.poll 的事件标记，表示可以尝试写入。","可写仍可能只写入部分字节，检查实际返回的长度。",calc("tcp.writable"),2)
add("host","标准库内部调用","host 是标准库实现连接宿主的内部入口，应用通过公开接口调用。","用 Std.System 查询宿主支持的功能。下面只读取常量。",calc("System.fileRead").replace("main","use Std.System;\nmain"),1)
// Keep networking examples offline. The signature is checked and the
// executable entry only prints a note. No connection is opened by a lesson.
for(const [key,title,meaning,sample] of [
  ["listen","监听入口","在指定地址和端口创建非阻塞监听句柄。端口 0 由系统选择。","start() = tcp.listen(tcp.loopback,0);"],
  ["port","实际端口","从监听句柄读取实际端口号，常与自动分配端口配合。","portOf(h) = tcp.port(h);"],
  ["accept","接收连接","从监听句柄取出已到达的连接。先检查错误或稍后重试标记。","acceptOne(h) = tcp.accept(h);"],
  ["close","关闭句柄","释放不再使用的句柄，成功时返回 0。","finish(h) = tcp.close(h);"],
  ["poll","等待事件","传入句柄、事件和毫秒数，超时返回 0。等待 0 毫秒立即返回。","ready(h) = tcp.poll(h,tcp.readable,0);"],
  ["recv","接收字节","用 edit 传入可写空间，非空目标收到 0 表示对端结束发送。","buffer data[32];\nreceive(h) = tcp.recv(h,edit data);"],
  ["send","发送字节","传入只读字节，实际接受的字节数可能小于请求长度。",'sendWord(h) = tcp.send(h,"JAL");']
])add("tcp."+key,title,meaning,"函数供阅读。入口只打印提示，不调用网络接口。",program('print "offline";',sample),"offline")
section="方程与求解"
add("?x","求一个实数解","每次写未知量都带问号。得到唯一实数解后，直接用名字读取 f64 值。","把等号右边改成 3，先求 x，再算它的平方。",program("?x + 4 = 2;\n?y = x^2;\nprint y;"),4)
add("solve","联立方程","在同一个块内列出方程，一起求解未知量。块结束后可用解出的名字。","两数之和为 8、差为 2。把最后一行改成输出 y。",program("solve {\n    ?x + ?y = 8;\n    ?x - ?y = 2;\n}\nprint x;"),5)
add("each ?x","逐个遍历实根","每个不同的实根执行一次循环体，根的顺序没有保证。无实根时跳过。","把右边的 9 改成 0，再改成 -1，比较计数。",program("n := 0;\neach ?x^2 = 9 {\n    n -> n + 1;\n}\nprint n;"),2)
add("complex","遍历复根","each complex 允许复数解。用 .re 和 .im 分别读取实部和虚部。","两个根是 i 和 −i。把判断改成 z.im > 0.0，只会计入 i。",program("n := 0;\neach complex ?z^2 + 1 = 0 {\n    when z.im != 0.0 { n -> n + 1; }\n}\nprint n;"),2)
add("f64.sqrt","浮点平方根","求非负 f64 值的平方根。负实数得到 NaN，传入的负零保留符号。","这里转成整数再输出。把 9.0 改成 16.0，结果为 4。",calc("u32.cast(f64.sqrt(9.0))"),3)

section="位计数"
add("u32.popcount","统计置位数","统计一个 u32 的 32 位中有多少位是 1。","把 0b1011 改为 0b1000，只有最高的那一位是 1。",calc("u32.popcount(0b1011)"),3)
add("u32.clz","前导零位数","从最高位开始数连续的零。输入为 0 时返回 32。","值 8 的最高置位在第 3 位，前面有 28 个零。",calc("u32.clz(8)"),28)
add("u32.ctz","尾随零位数","从最低位开始数连续的零。输入为 0 时返回 32。","把 12 换成任意奇数，最低位是 1，所以结果为 0。",calc("u32.ctz(12)"),2)

section="原生互调"
// C ABI declarations require a native build. Keep a runnable JAL body
// alongside each declaration so the offline manual works on Wasm too.
add("extern","声明外部函数","在文件顶层声明原生函数，形参与返回类型要和外部实现一致。","注释给出原生声明。这里运行本地函数，无需链接外部库。",program("print add(2,3);","// extern add(x,y):u32;\nadd(x,y) = x + y;"),5)
add("export","导出函数","在顶层函数前加 export，可向原生宿主提供 C 调用接口。","注释展示导出写法。这里直接调用同一公式，未生成动态库。",program("print twice(21);","// export twice(n) = n * 2;\ntwice(n) = n * 2;"),42)

section="易混写法"
add("import","导入时使用 use","项目源码用 use 导入。写 import 加模块名会收到语法提示。","比较 use 模块、use 模块.成员和 use 模块 as 别名。",program("print area(3,4);",geometry+"\nuse Geometry;"),12)
add("&&","逻辑与写成 and","JAL 的短路逻辑与写成 and。单个 & 逐位处理整数。","左侧检查成立后才算右侧，适合在除法前检查除数。",either("2 != 0 and 4 / 2 == 2"),"yes")
add("||","逻辑或写成 or","JAL 的短路逻辑或写成 or。单个竖线可表示按位或，也可列出角色类型。","左侧已为真时，右侧的求值会被跳过。",either("true or false"),"yes")
add("~","用异或翻转位","当前语法没有 ~ 运算符。用按位异或和掩码翻转指定的位。","只翻转最低四位时，掩码用 0b1111。",calc("0b1010 ^ 0b1111"),5)
add("++","显式递增","递增用箭头写回新值。没有单独的自增和自减运算符。","要递减则写 n -> n - 1，并先考虑下界。",program("n := 4;\nn -> n + 1;\nprint n;"),5)

add("--","显式递减","减一后写回要写成 n -> n - 1。两个减号不会自动修改 n。","若 n 初值为 0，先检查下界再做减法。",program("n := 4;\nn -> n - 1;\nprint n;"),3)
add("/* */","多行注释","JAL 只识别双斜线行注释。多行说明需要逐行加上 //。","将注释放在数值后面时，别让它遮住分号。",program("// 单价\nprice = 6;\n// 数量\nprint price * 3;"),18)
add("#","井号","井号不引入注释或预处理指令。定义常量可以直接使用等号。","字符串里可以直接写井号。",program('mark = "#";\nwrite mark;'),"#")
add("@","邮箱中的符号","标识符里不能用 @。它可以作为文本或单个字节出现。","把 write 改为 print，可查看这个字节的数值。",program("write '@';"),"@")
add("$","美元符号","双引号中的美元符号按原样输出，不会替换为变量值。","先写前缀，再用 print 输出变量的十进制值。",program('price = 6;\nwrite "$";\nprint price;'),"$6")
add("\x60","反引号","反引号不能包围源码中的字符串。用双引号输出含反引号的文本。","用单引号包围反引号，再用 print 查看字节编码。",program('write "\x60JAL\x60";'),"\x60JAL\x60")

export const keywords="main buffer true false and or else read write".split(" ")
export const contextual="module use as record object role self pure noalloc edit before sum list snapshot copy into from in each next when stop do print fail catch defer rule fit keep solve complex extern export".split(" ")
export const kindOf=e=>keywords.includes(e.term)?"关键字":contextual.includes(e.term)?"上下文词":e.section==="易混写法"?"易混写法":e.section==="内置接口"?"内置名称":e.section==="类型与字面量"?"类型与字面量":e.term.startsWith("\\")?"转义字符":e.term.startsWith(".")&&e.term.length>2?"序列属性":"语法与符号"

