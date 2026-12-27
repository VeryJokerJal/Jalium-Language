# Jalium 语法

## 读懂一份完整程序

在 Jalium 里，变量、函数和循环都可以定义一个结果。读代码时先看等号左边，找到结果的名字和输入。再看右边，找到它在什么条件下给出答案，或如何进入下一轮。

```jalium
gcd(a, b) = {
    b == 0 => a;
    next b, a % b;
}

main = {
    limit = gcd(1071, 462);
    total [i = 1, sum = 0] = {
        i > limit => sum;
        next i + 1, sum + i;
    };

    print limit;
    print total;
    0;
}
```

运行 `./jal run examples/basics.jal`，第一行是 1071 和 462 的最大公约数 21，第二行是从 1 加到 21 的和 231。

- `gcd(a, b)` 接受两个外部输入。遇到 `next` 就以新的输入从函数开头再来一轮。这里每一轮都复用当前调用，栈深不随迭代次数增长。
- `limit` 只求值一次。定义完成后，它是一个不可修改的整数。
- `total` 有自己的初始状态。满足 `i > limit` 时，答案 `sum` 交给 `total`，外层的 `main` 继续打印。没有提前结束整个函数。
- 最后的 `0` 是 `main` 的结果，也是这里的进程退出状态。

## 分号和花括号

```jalium
twice(x) = x * 2;
main = { n = 21; print twice(n); 0; }
```

两条定义可以写在同一行。块内也可以任意折行，下面的写法和上面的程序都打印 42。

```jalium
twice(x) = x * 2;
main =
{
n = 21;
    print twice(
        n
    );
0
}
```

- 用 `{ ... }` 划分函数体、局部结果、条件分支以及 `when` 和 `each` 的作用域。空格、Tab、空行和换行都不决定块的边界。仍须用空白分开相邻的名字，`:=`、`=>`、`->`、`==` 等运算符内部不能插入空白。
- 块内相邻的简单语句之间写 `;`，换行不会自动补分号。右花括号能结束最后一条语句。块本身结束后也可省略分号，例如 `when ready { print 1; }`。
- `main = { 42; }` 和 `main = { 42 }` 都返回 42。结果块必须给出最终答案。结尾的分号不会丢弃结果，也不会自动返回 0。空语句和连续分号会报错。
- `//` 注释延续到行尾。注释和字符串中的 `;`、`{`、`}` 作为文本处理。

## 声明和修改

| 写法 | 含义 |
| --- | --- |
| `rate = 3;` | 绑定一个只读值 |
| `?x +4=2;` | 解方程，把唯一实数解 `-2` 绑定到只读的 `x` |
| `cost(n) = n * 3;` | 定义一个接受整数的函数 |
| `free := 8;` | 在函数内声明可变局部量，在文件顶层声明可变全局量 |
| `free -> free - 1;` | 修改已声明的可变变量 |
| `a -> b, b -> a;` | 交换两个可变标量。先取齐全部旧值，再写回 |
| `price == 0` | 比较两个值，得到布尔值 |
| `price == 0 => 5;` | 条件满足时把 5 交给当前定义 |

同一作用域中的名字只能定义一次，内层不能遮蔽活动名字。整数和布尔值都可通过 `=` 和 `:=` 绑定。变量不能通过修改改变类型。修改标量的右侧可以直接读取数组、切片和记录字段。函数调用和输入要在修改前单独求值，包含下标内的调用和输入。普通整数的加、减、乘和一元负号逐步检查溢出。需要明确保留回绕行为的代码可以使用 `+%`、`-%`、`*%`。

### 用问号标出未知数

在方程里用 `?x` 表示未知数，等号两边写表达式。解出来以后直接用 `x`，也能把它当作下一条方程里的已知数。下面的程序依次打印 `-2` 和 `4`。

```jalium
main = {
    ?x +4=2;
    ?y = x^2;
    print x;
    print y;
    0;
}
```

方程使用单个 `=`，其中的 `^` 表示乘方。普通表达式用 `==` 比较相等，用 `^` 做按位异或。遇到多个解可用 `each ?x^2 = 4 { print x; }` 分别处理。联立方程、复数和失败处理见[源码里的方程](numerics.md#源码里的方程)。

### 跨函数共享一个标量

```jalium
counter := 42;

twice() = {
    counter -> counter * 2;
    0;
}

main = {
    print counter;
    do twice();
    print counter;
    0;
}
```

程序依次打印 42、84。在文件顶层、第一个函数之前用 `:=` 定义可变标量。初始值必须是编译期可求值的数值或布尔值。每次进入程序入口都会先初始化，然后各函数共享同一份值。写入使用 `->`，`pure` 函数不能读写这些变量。每个可变全局量占一个存储声明名额，和缓冲区等共用 32 个名额。模块内声明和没有 `main` 的 C 导出暂不支持这种初始化。

## 编译期常量

```jalium
module Page {
    width = 1 << 6;
    height = 32;
    pixels = width * height;
}

planes = 3;
buffer image[Page.pixels * planes];

main = {
    print image.size;
    0;
}
```

这段程序打印 6144。顶层和模块中，`名字 = 表达式;` 在编译时求出一个不可修改的数值或布尔值。使用前要先定义。常量也能用在固定数组、列表和快照的容量中。`u32` 常量可以直接用于 `rule`、`fit` 和 `keep` 的算式。

- `width = 64;` 绑定一个值，使用时写 `width`。`width() = 64;` 定义一个无参函数，调用时写 `width()`。入口 `main = ...` 仍在程序运行时执行。
- 可以用已有常量、数字、单字节和打包字面量、布尔值、括号与普通标量运算。位宽、运算顺序和短路行为与函数内一致。实际求值遇到零除数会报编译错误。短路跳过的部分也须通过名字和类型检查。
- 常量不能包含函数调用、输入、可变数据或结果块。容量必须是非零整数。常量直接成为使用处的值，不占局部槽和运行时的存储。

[滑动平均](../examples/window.jal)只需修改位数 `shift` 就能一起改变窗口大小、环形下标和求平均值的除数。输入字节 1 到 9，得到两个完整窗口的均值 4 和 5。

```sh
printf '\001\002\003\004\005\006\007\010\011' | ./jal run examples/window.jal | od -An -t u1
```

## 默认溢出检查

普通机器字表达式使用 `u32`。所有定宽整数的每次加、减、乘和一元负号都检查结果。即使后面的运算能把数值带回范围，中间溢出也会失败。常量表达式 `4294967295 + 1` 会在加号所在行报告 `integer overflow`。

```jalium
addOne(n)? = n + 1;
main = {
    value = addOne(4294967295) catch code => code;
    print value;
    print 4294967295 +% 1;
    0;
}
```

输出依次为 75 和 0。带 `?` 的函数发生溢出时按 `fail 75` 返回，已注册的 `defer` 逆序执行。普通函数及 `main` 触发陷阱，原生程序退出 71，Wasm 抛出运行时错误，均跳过清理。调用前计算的实参遵循调用方的声明。`catch` 只能处理被调用函数返回的错误。

需要按模 2³² 计算时使用 `+%`、`-%` 或 `*%`，优先级与对应普通运算符一致。旧程序用 `-1` 表示全一位模式时可改为 `0xffff_ffff` 或 `0 -% 1`。解析字符时应先确认字节落在 `'0'` 到 `'9'` 内，再减去 `'0'`。`fit` 和 `keep` 的溢出仍走关系自己的失败分支。

## 定宽数值和类型推断

下列类型可用于常量、局部变量、参数、返回值和算术表达式。带类型的整数字面量会检查完整幅值和符号，支持十进制、十六进制、二进制及数字间的下划线。

| 类型 | 写法 | 传值占用的 32 位槽 |
| --- | --- | --- |
| `u8`、`u16`、`u32` | `u8(255)`、`u16(65535)`、`42` | 1 |
| `i8`、`i16`、`i32` | `i8(-128)`、`i16(-1)`、`i32(42)` | 1 |
| `u64`、`i64` | `u64(0x1_0000_0000)`、`i64(-1)` | 2 |
| `u128`、`i128` | `u128(340282366920938463463374607431768211455)`、`i128(-1)` | 4 |
| `f16`、`f32`、`f64` | `f16.fromBits(0x3c00)`、`f32.fromBits(0x3f800000)`、`f64.fromBits(0x8000000000000000)` | 1、1、2 |

表中的槽数计入每个函数原有的 127 槽限制。例如，31 个同时存活的 `u128` 局部值占 124 槽，再增加一个就会超限。

```jalium
limit = u128(340282366920938463463374607431768211455);
pass(value:u128) = value;
main = {
    print bits(pass(limit), 3);
    print bits(i8(-128));
    print bits(f64.fromBits(0x8000000000000000), 1);
    0;
}
```

程序依次打印 4294967295、128 和 2147483648。`bits(value, index)` 从扩展数值取一个 `u32`，从最低位的第 0 个字开始。索引必须是范围内的整数字面量，省略时取第 0 个字。有符号整数按声明宽度的补码保存，窄值的槽高位清零。直接传递浮点位模式会保留负零和 NaN 的载荷。

### 字面量和上下文

```jalium
add(a:i32, b:u32) = a + b;
half(x:f64) = x / 2.0;
main = {
    n = 2147483648;
    print bits(n, 1);
    print bits(add(-1, 43));
    print u32.cast(half(85.0));
    0;
}
```

程序打印 0、42 和 42。`add` 的结果是 `i64`。`half` 先算出 42.5，再显式转换成整数。

- 传给定宽参数、赋给已知类型的变量或数组元素时，字面量优先服从目标类型。与已知扩展数值做运算时，紧跟运算符的整数字面量会先尝试左操作数的类型。例如 `i8(127) + 1` 在编译期溢出。
- 推断有符号整数字面量时按 `i32`、`i64`、`i128` 的顺序选择能保存完整值的类型。例如 `bits(2147483648, 1)` 可取出第 1 个字，`bits(-9223372036854775809, 3)` 可取出第 3 个字。提供标准库包时，超出 `i128` 范围且没有定宽目标的字面量会推断为 [`BigInt`](stdlib.md#任意精度数值)。要使用无符号 128 位整数，可写 `u128(...)`。显式定宽目标仍检查范围。
- 为兼容现有程序，`main` 的结果、未标注参数、索引、普通机器字算式、`read` 和字节读取仍使用 `u32`。能放进机器字的正整数字面量绑定在这些位置保留原有行为。不可变的字面量绑定可以在带类型的使用位置再确定宽度。例如 `a = 1; b = 2; n = a - b;` 在局部定义中得到有符号的 −1。涉及多个不同宽度时，用显式构造固定类型。
- 小数或科学计数法默认使用 `f64`，例如 `0.125`、`5e-324`。传给 `f16` 或 `f32` 参数时直接舍入到相应精度。用 `Decimal(0.1)` 直接读取精确十进制值，详见[大数运算和转换](stdlib.md#任意精度数值)。写 `1..4` 仍然表示区间。
- `u64(42)` 是整数字面量。转换变量写 `u64.cast(x)`。浮点数可以写 `f32.cast(1.25)` 或 `f32.fromBits(0x3fa00000)`。若项目有同名函数，请先定义再调用，或用模块名限定调用。`f16(42)` 仍按普通函数调用解析。

### 混合运算和显式转换

自动提升根据两种类型的整个取值范围决定。比较也遵循同样的规则。整数与布尔值不互相转换。

| 操作数类型 | 结果或要求 |
| --- | --- |
| `i16` 与 `i64` | `i64` |
| `i32` 与 `u32` | `i64` |
| `i64` 与 `u64` | `i128` |
| `i128` 与 `u128` | 必须显式转换 |
| `f16` 与 `f32` | `f32` |
| `i32` 与 `f64` | `f64` |
| `i64` 与 `f64` | 必须显式转换 |

两种整数取能容纳双方的最小公共整数类型。整数和浮点数混合时，已有的浮点类型必须能精确表示该整数类型的全部值。传给浮点参数的整数字面量也必须能精确表示，例如 `f32` 能接收 16777218，不能自动接收 16777217。`f64.cast(i64(9007199254740993))` 允许舍入到 9007199254740992。转换到整数时向零截断，结果超界、无穷或 NaN 都会失败。要取得位模式请使用 `bits`。

### 运算边界

整数支持四则运算、余数、比较、按位运算和移位。除法向零截断，余数与被除数同号。最小有符号整数除以负一或对负一取余按溢出处理。右移有符号负数时保留符号。移位计数按左值位宽取模。回绕运算按结果位宽取模。

动态整数溢出在 `?` 函数中返回 75，零除数返回 76。普通函数直接触发陷阱。原生目标上，原有 `u32` 除零退出 70，扩展整数运算失败退出 71。常量求值时报告运算符所在行。

浮点支持加、减、乘、除、取负和比较。结果按最近值舍入，距离相同时取偶数。支持非正规数、正负零、无穷和 NaN。浮点除以零遵循浮点规则。`1.0 / -0.0` 得负无穷，`0.0 / 0.0` 得 NaN。正负零相等，NaN 与自身不相等。浮点不支持取余、按位或回绕运算。

`f32.sqrt(x)`、`f64.sqrt(x)` 对同类型的浮点数开平方，保留负零，负数得到规范 NaN，正无穷得到正无穷。需要把负数或非有限值作为错误处理时，使用 [Std.Math](stdlib.md#stdmath) 的 `sqrtF32(x)?`、`sqrtF64(x)?`。求多项式的根见[数值计算](numerics.md)。

`f32.abs(x)` 和 `f64.abs(x)` 仅清除符号位，负零变为正零，NaN 的载荷保持原样。`f32.isFinite(x)` 和 `f64.isFinite(x)` 在参数为无穷或 NaN 时返回 `false`，其余情况返回 `true`。每个操作都只求值一次，参数的类型须与操作前缀相同。

`u32.popcount(x)` 返回二进制表示中 1 的数量。`u32.clz(x)` 和 `u32.ctz(x)` 分别统计前导和尾随的零位，参数为零时都返回 32。这三个操作直接返回 `u32`，无需导入标准库。

### 打印负数与读取原始位

```jalium
absw(n:i32) = {
    n < 0 => -n;
    n;
}

main = {
    print absw(i32(-5));
    print ~3;
    a = i64.fromBits(0xffff_fff9, 0xffff_ffff);
    print a / 2;
    print a % 2;
    0;
}
```

依次输出 5、−4、−3、−1。`print` 直接按各整数类型的有符号性和位宽输出十进制，支持 8、16、32、64、128 位，最小负数也可以打印。`-n` 遵循溢出检查规则，所以不能在原位宽内对最小负数取绝对值。`~` 逐位取反，保留已知整数类型。`~3` 对有符号整数字面量操作，`~u8(3)` 得到 252，`~read` 按 `u32` 处理。

- 需要有符号结果时直接写 `print i32(-7) / i32(2);`，得到 −3。
- 需要低 32 位时写 `print bits(i32(-7) / i32(2));`，得到 4294967293。
- 数值转换写 `u32.cast(x)`。负值超出目标范围会报溢出。`u32(x)` 不是内建的转换写法。
- 读取二进制数据时，`i32.fromBits(lo)`、`i64.fromBits(lo, hi)`、`u64.fromBits(lo, hi)` 以及四个参数的 `i128.fromBits` 和 `u128.fromBits` 从低到高组合原始 `u32` 字。`f32.fromBits(word)` 和 `f64.fromBits(lo, hi)` 也接受运行时的原始字，保留负零和 NaN 的原始位。每个实参只求值一次。读取一个原始 `u32` 字可直接使用 `data[pos:le32]`。

## 记录和模块

用 `record` 给一组整数起字段名。记录可直接传给函数，调用处只需写一次记录名。下面把矩形的宽和高交换，原值仍然可读。

```jalium
module Geometry {
    record Size(width, height);
    area(s:Size) = s.width * s.height;
}

main = {
    original = Geometry.Size(6, 7);
    rotated := original;
    rotated -> Geometry.Size(rotated.height, rotated.width);
    print rotated.width;
    print Geometry.area(original);
    0;
}
```

第一行打印 7，第二行打印 42。记录是按值保存的一组固定槽，修改副本不会影响原值。字段数为 1 至 127，字段默认为 `u32`，也可以显式标注 `u32` 或 `bool`，按声明顺序传入。相同的字段列表也不能让两个不同的记录类型互相替代。

- 局部记录也可以单独更新字段，例如 `rotated.width -> rotated.width + 1;`。在构造完整的新记录时，先算完所有字段再覆盖旧值。记录与字段更新可以直接读取数组元素，调用对象方法和已声明的 `pure` 函数。右侧不能调用未声明纯计算的函数或读取输入。
- 参数写成 `s:Size`，在模块外写成 `s:Geometry.Size`。记录参数只读。记录、接受记录的函数和返回记录的函数须先定义再调用。暂不支持记录字段嵌套或字段默认值。
- `module` 定义一组常量、函数、记录、对象、角色和关系。内部调用可省略当前模块名。外部可以写限定名，也可以用 `use` 导入。构造和参数声明优先使用模块内已声明的同名记录，其次是顶层记录。模块不可重开、嵌套或包含 `main`。文件名不会隐式创建模块。
- 多个源文件可组成一个程序。命令行接受目录，按文件名顺序连接其中的 `.jal` 文件。具体约定见[工程与增量编译](projects.md)。

记录也可以作为 `next` 的一个输入。下面的递推每轮只保留一对相邻的数，答案为 55。

```jalium
record Pair(current, following);

fib(n, pair:Pair) = {
    n == 0 => pair.current;
    next n - 1, Pair(pair.following, pair.current + pair.following);
}

main = fib(10, Pair(0, 1));
```

函数、局部块和私有循环可以直接给出一条记录。编译器从返回路径推断类型，所有产生结果的路径必须使用同一个记录类型。`stop` 会结束整个程序，不参与结果类型选择。`main` 的答案仍须是整数。

```jalium
record Span(begin, end);

intersect(a:Span, b:Span) = {
    lo = { a.begin > b.begin => a.begin; b.begin; };
    hi = { a.end < b.end => a.end; b.end; };
    hi <= lo => Span(lo, lo);
    Span(lo, hi);
}

main = {
    overlap = intersect(Span(5, 10), Span(8, 12));
    print overlap.end - overlap.begin;
    print intersect(Span(3, 6), Span(4, 7)).begin;
    0;
}
```

依次输出 2 和 4。直接选择函数结果中的字段只执行一次调用。记录结果不需要堆分配。函数的参数和活动局部变量合计最多 127 个标量槽，一条记录按字段数占槽。递归返回记录时，先让编译器看到一条确定记录类型的返回路径。

[二分查找](../examples/bounds.jal)用 `[span = Span(0, values.size)]` 声明私有循环状态，每轮用 `next Span(...)` 缩小区间。输入首字节是查找键，后面是最多 4,096 个升序字节。输出匹配区间起始下标和匹配数量。

```sh
printf 'cabbcccdf' | ./jal run examples/bounds.jal
```

## 对象与角色

```jalium
object Tank(level) {
    left() = level;
    pour(n)? -> {
        n > level => fail 41;
        level -> level - n;
    }
    fill(n)? -> {
        n > 0xffff_ffff - level => fail 42;
        level -> level + n;
    }
}

main noalloc = {
    source := Tank(7);
    target := Tank(2);
    print source.pour(3)?.left();
    print source.left();
    edit source.pour(3), target.fill(3) {
        keep source.left() + target.left() else fail 43;
    }?;
    print source.left();
    print target.left();
    0;
}
```

依次打印 4、7、4、5。`object` 的构造按字段顺序传值，外部只能通过方法观察和变更私有状态。字段可以包含先前声明的记录、对象和角色。

- `left() = level;` 观察对象。`pour(n)? -> { … }` 基于私有字段提出变更，正常结束得到更新后的整个对象。`?` 表示必须处理失败。`self` 表示当前对象。
- 普通调用保留原值，可连续试算。`edit` 接受一个或多个变更，在所有方法与检查通过之后统一写回。对数组项可写 `edit rows[i].pour(n) as a, rows[j].fill(n) as b { keep a.left() + b.left() else fail 43; }?;`。
- `keep` 在提交检查中比较原状态和候选状态，检查中间算术溢出。示例中的检查也可简写为 `keep sum(.left()) else fail 43;`，它会计入本次 `edit` 的全部参与者。`条件 => fail 代码;` 检查新状态。`catch code => …;` 可以代替传播，把失败分支的结果交给所在定义。
- 在第一个方法前写 `edit { keep free + held else fail 41; held > limit => fail 42; }`，即可对每个转换方法的成功结果执行同一组检查。各转换必须写 `? ->`。每步试算、提前返回和联合提交都会检查，构造与只读查询不触发。见[工时分配](../examples/budget.jal)。
- 在联合提交中写 `as picked`，后续参与者的下标和参数可直接用 `picked` 读取提案，`before(picked)` 读取旧值。原名保持原值。别名只读，不会带出该语句或传到错误分支。见[按实际数量取货](objects.md#把试算结果交给下一个对象)。
- 在共享检查里用 `before(done)` 读取进入本次方法时的私有字段。在联合检查里用 `before(target).left()` 观察进入本次 `edit` 时的对象。若写了 `as b` 就使用 `before(b)`，下标不会再次求值。[进度汇报](objects.md#对照新旧状态)演示两种写法。
- 共享公式可以用 `keep free + video.size() + audio.size() else fail 51;`。子对象通过无参数、不可失败、返回 `u32` 的观察方法提供已知值。更新它们后写 `keep free -> ?;`，即可从原有总量算出新的剩余空间。所有字段都是对象或角色时，可以用 `sum(.size())` 逐一求和。见[子对象参与父对象公式](objects.md#让子对象参与父对象的公式)。
- 转换方法能用 `keep free -> ?, held -> held + n;` 反推选定字段。只求这一个字段时，`free` 必须在对象的全部守恒公式中恰好出现一次。公式的目标值取自方法入口，右侧读取本条语句开始时的值。见[同一公式的三种用法](objects.md#让对象根据同一条规则反推不同字段)。
- 用 `keep start -> at, frames -> ?, free -> ?;` 可同时求出多个字段。每个问号需要一条参与求解的公式。编译器按依赖顺序逐个消去未知量，无法确定下一步时会报错。见[剪辑与缓存](objects.md#两条公式同时求出两个字段)。
- 对象方法限制为纯计算，辅助函数需要显式声明 `pure`。对象按值传递，序列遵守原有的借用规则。对象可以存入定长数组、列表或快照。更新局部变量时也能直接调用方法，例如 `total -> total + item.cost(5);`。
- `role Price = Fixed | Metered;` 自动收集可以共同调用的方法。`Price(Fixed(12))` 构造一个角色值，调用时按其中的具体类型选择实现。同一个对象可以用于多个角色。

详细的失败顺序、检查块和布局见[对象手册](objects.md)。[转账](../examples/accounts.jal)、[结算](../examples/settlement.jal)和[购物](../examples/checkout.jal)分别展示动态下标、多个实现和嵌套对象。

## 布尔状态

```jalium
record Task(done:bool, cost);
list tasks[8]:Task;
buffer selected[8]:bool;

count(includeDone:bool) = {
    sum := 0;
    each i, task in tasks {
        when selected[i] and (includeDone or !task.done) {
            sum -> sum + task.cost;
        }
    }
    sum;
}

main noalloc = {
    tasks[] -> Task(false, 42);
    tasks[] -> Task(true, 8);
    selected[0] -> true;
    selected[1] -> true;
    print count(false);
    print count(true);
    0;
}
```

先打印未完成任务的总成本 42，再打印全部选中任务的总成本 50。函数参数显式声明 `bool`，局部绑定和循环状态则从初值推断。比如 `main [waiting = true] = { waiting => next false; 0; }`。比较、逻辑运算和返回布尔结果的函数均可用作初值。

- 数组、列表、快照和切片支持 `bool`。布尔序列的一个元素占一个字节，记录字段统一占四字节，包含布尔字段。数组的初值为 `false`。
- 布尔值不可与整数混算。条件直接写 `when task.done { ... }`。按字节读取时先用比较表达式明确含义，例如 `selected[] -> flag != 0;` 适用于布尔列表。
- 原始字节输入输出、`:le32` 和跨类型 `copy` 均不能用来改写布尔序列。需要传输时，先按协议显式编码。[按列筛选](../examples/select.jal)用一列布尔标记驱动两列不同类型的数据。

## 用 `use` 导入库

在工程顶层写一次 `use Std;`，同一入口的所有文件都能用模块短名。编译器只加载引用到的模块及其依赖。下面的程序使用三个模块，输出 `42`。

```jalium
use Std;

main = {
    value = Convert.parseU32("21")?;
    do Console.writeU32(Math.max(value, 42));
    0;
}
```

只需要一组模块时可写 `use Std.IO;`，然后直接使用 `Console.writeLine` 和 `Path.fileName`。要直接使用模块内的全部公开成员，可以写 `use Std.Math.*;`，再用 `max(3, 5)`。详见[标准库导入与别名](stdlib.md)。

项目模块写一次 `use Geometry;` 就能使用其中的记录和函数。

```jalium
module Geometry {
    record Size(width, height);
    area(box:Size) = box.width * box.height;
}

use Geometry;

main = area(Size(7, 6));
```

这个程序返回 42。`Size` 和 `Geometry.Size` 是同一种记录。`area` 直接调用 `Geometry.area`。

| 写法 | 当前作用域中的用法 |
| --- | --- |
| `use Geometry;` 或 `use Geometry.*;` | `area(Size(7, 6))` |
| `use Geometry as G;` | `G.area(G.Size(7, 6))` |
| `use Geometry.area;` | `area(Geometry.Size(7, 6))` |
| `use Geometry.area as pixels;` | `pixels(Geometry.Size(7, 6))` |
| `use Series[u8] as Bytes;` | 以 `u8` 实例化下面的泛型模块，用 `Bytes.swap` 调用 |

- `use` 是声明区的上下文关键字，后面接库名。`use(x)` 仍按函数语法解析。`as` 指定本地名字，原库名仍可用于限定调用。
- 每条导入以 `;` 结束。可以放在顶层或模块的声明区。泛型实例在顶层创建。只导入已经声明的库。多个文件按[工程输入顺序](projects.md)组合，`use` 不读磁盘、不联网。
- 整库导入只公开库自己声明的名字。在模块内部导入的名字只供本模块使用，外部不能通过这个模块再次导入它们。重名时报错，可以用 `as` 区分。方法随对象类型使用，字段仍然私有。
- 导入保留类型、失败传播、只读和 `noalloc` 检查。普通导入不增加包装函数、运行时查找或额外的机器指令。直接写 `Geometry.area` 也有效。
- [预订入口](../examples/orders/90-main.jal)用 `use Orders;` 导入订单模块。[网络入口](../examples/orders/tcp/90-main.jal)用 `use Orders as Ledger;` 给同一模块起别名。

## 调用原生函数

文件顶层用 `extern c_sum(data:[u8]):u32;` 声明 C 函数，用 `extern "C++" scale(x, gain):u32;` 声明全局 C++ 函数。导出写作 `export add(x,y) = x + y;`，返回类型由函数体推断。C、C++ 和 C# 可以通过 C ABI 调用导出的函数。库允许省略 `main`。

外部声明要写在首次调用之前。只读视图参数传给原生函数时包含地址和元素个数。传入可写视图须在形参和调用处都标记 `edit`。导出函数只返回标量，宿主在同一线程读取 `jal_last_status()` 判断是否成功。

见[互调指南](interop.md)中的构建命令、类型映射、数组借用和失败处理。

## 泛型模块

```jalium
record Pair(key, value);
buffer bytes[4];
buffer pairs[2]:Pair;

module Series[T] {
    swap(edit data:[T], i, j) noalloc = {
        value = data[i];
        data[i] -> data[j];
        data[j] -> value;
        0;
    }
}

use Series[u8] as Bytes;
use Series[Pair] as Pairs;

main noalloc = {
    bytes[0] -> 21;
    pairs[1] -> Pair(7, 21);
    do Bytes.swap(edit bytes, 0, 3);
    do Pairs.swap(edit pairs, 1, 0);
    print bytes[3] + pairs[0].value;
    0;
}
```

程序打印 42。两次调用使用同一个定义。第一次数组按字节读写，第二次交换完整的两字段记录。编译器按指定类型生成普通函数，运行时不用查询类型。

- 方括号里是类型参数，可以有多个，例如 `module Convert[From, To] { ... }`。实例以独立的模块名使用，例如 `use Convert[Point, Geometry.Size] as ConvertPoint;`。定义、实际类型和实例要按依赖顺序声明。
- 可以传入 `u8`、`u32`、`bool` 或已经声明的记录。形参 `values:[T]` 接收只读切片，`edit values:[T]` 接收可写切片。形参 `value:T` 按值传入一个元素，字节读取和单独传值仍使用 `u32`。
- 每个实例都检查字段、记录构造、借用、失败传播和 `noalloc`。函数可以要求某个字段，例如写 `item.key`。缺少该字段的类型不能用来实例化这个模块。不能直接调用未指定类型的 `Series.swap`。
- 当前编译一个完整程序时，每个泛型模块都要有至少一个具体实例。即使没有调用，也要让定义经过一次完整的类型检查。类型参数不能重名或遮蔽活动名字。单个模块最多有 127 个类型参数。
- [旋转](../examples/rotate.jal)示范同一模块中的函数互相调用。[按列筛选](../examples/select.jal)让字节列和记录列按同一份标记原地保留所选行。列的长度只由调用者显式缩短。

## 条件就是结果的一部分

要把固定值改为按条件计算的值，可以把等号右侧换成一个结果块。条件从上往下判断，第一条成立的路径给出答案。最后一个表达式是其他情形的答案。

```jalium
main = {
    amount = 78;
    fee = {
        amount >= 100 => 0;
        amount >= 50 => 5;
        8;
    };
    print amount + fee;
    0;
}
```

这里 `fee` 取 5。要在多处使用这套定价逻辑，把 `fee =` 提取成 `shipping(amount) =`，内部三行无需改变。

```jalium
shipping(amount) = {
    amount >= 100 => 0;
    amount >= 50 => 5;
    8;
}

main [total = 0] = {
    amount = read;
    amount == 256 => {
        print total;
        0;
    }
    next total + amount + shipping(amount);
}
```

`=>` 后也可以用花括号包住一组操作，最后仍要给出结果或 `next`。例如输入结束时，程序先打印合计，再以 0 结束。

**只想做一件事，然后继续执行**时写 `when`。例如 `when !accepted` 下只打印拒绝提示，块后的语句仍会执行。带有 `=>` 的判断则可以从动作块内提前给出当前定义的结果。

## 循环状态跟着结果走

```jalium
fib(n) [i = 0, a = 0, b = 1] = {
    i == n => a;
    next i + 1, b, a + b;
}

main = {
    each i < 11 {
        print fib(i);
    }
    0;
}
```

`fib(n)` 只有一个外部输入。方括号里的 `i`、`a` 和 `b` 是这次调用的私有状态。调用者写 `fib(10)` 即可。

| 定义头 | 调用或读取 | `next` 对应的顺序 |
| --- | --- | --- |
| `gcd(a, b) =` | `gcd(1071, 462)` | `a, b` |
| `fib(n) [i = 0, a = 0, b = 1] =` | `fib(10)` | `i, a, b`，外部输入 `n` 固定 |
| `total [i = 1, sum = 0] =` | `total` | `i, sum`，计算完可直接读取 |
| `main [valid = 0] =` | 程序入口 | `valid` |

- 初始状态只求值一次，按书写顺序建立。后面的初值可以读取前面已经建立的状态。每一轮从正文第一行重新执行。
- `next` 从左到右计算全部新值，每个表达式都能读到本轮的旧输入。数量与当前定义的状态数量必须相同。参数和循环输入只读，不能用普通 `->` 覆盖。
- 遇到内层结果定义，`=>` 和 `next` 指向这个内层定义。没有参数和方括号的局部块不能跳回外层。每个结果定义至少要有一条给出值的路径。编译器不证明一定终止。
- `each i < count` 先求值一次上限，再从 0 遍历到 `count - 1`。上限为 0 时不执行。索引在循环内只读，离开循环块后失效。它是有确定次数的动作，`next` 始终针对最近的结果定义。

## 遍历区间和元素

```jalium
record Sample(time, value);
list samples[8]:Sample;

main noalloc = {
    each t in 4..7 { samples[] -> Sample(t, t * 2); }

    total := 0;
    each sample in samples { total -> total + sample.value; }
    print total;

    each i, sample in samples[1..3] {
        print i;
        print sample.time;
    }
    0;
}
```

先打印总和 30，接着打印下标与时间两组数 `0, 5`、`1, 6`。

- `each i in start..end` 遍历整数，包含起点，不含终点。起点大于或等于终点时跳过循环。两个边界按书写顺序各求值一次。只需从 0 开始计数时可写 `each i < end`。
- `each item in data` 每轮读取一个元素。数组、列表、快照、局部切片和序列参数都可用。可写参数也能遍历，但遍历期间对这份存储只有读权限。与数字区间不同，切片仍要求 `start <= end`，不能越过当前长度。
- `each i, item in data` 同时得到从 0 开始的下标和元素值。切片的下标相对于切片开头。两者都是只读的局部名字。记录按值取得，可以直接访问字段。
- 循环体可以修改其他数据，不能直接或间接改写正在遍历的存储。需要原地修改时，用数字区间访问各个位置，见[原地旋转](../examples/rotate.jal)。[流式游程编码](../examples/runs.jal)则逐字节遍历，把尚未结束的计数带到下一块。

## 让关系决定下一轮

```jalium
rule stock(free, held) = free + held;

reserve(free, held) = {
    n = read;
    n == 256 => held;
    next keep stock(free -> ?, held -> held + n) else held;
}

main = {
    print reserve(8, 2);
    0;
}
```

`rule` 说明库存总量怎样计算。每次读取一个请求数量。到达输入结束时给出已预订量。否则尝试按指定数量增加 `held`，通过保持总量计算出新的 `free`。

`next keep` 成功时带着新值进入下一轮。失败时保留旧状态，执行 `else` 后的答案。只允许修改当前定义的循环输入，未标出的状态自动保持。要跳过失败请求并继续处理，可把 `else held` 改成 `else next free, held`。

```sh
printf '\003\006\005' | ./jal run examples/reserve_batch.jal
```

初始状态为 8 件可用、2 件已预订。第一笔 3 件成功，第二笔 6 件超过剩余库存，立即给出 5，第三笔不再读取。

**只求值**时用 `fit`。把问号放到需要计算的位置，成功后名字只在这一条分支内有效。

```jalium
count(bytes) = {
    fit 4 + ?records * 3 == bytes => records;
    0;
}

main = count(19);
```

**修改现有变量后继续执行**时用 `keep`。以下程序在失败分支里只结束 `accepted` 的计算，然后继续处理下一笔。

```jalium
rule stock(free, held) = free + held;

main = {
    free := 8;
    held := 2;

    each i < 3 {
        request = read;
        request == 256 => 65;
        accepted = {
            keep stock(free -> ?, held -> held + request) else false;
            true;
        };
        when !accepted {
            print "rejected";
        }
        print free;
    }
    0;
}
```

`fit` 和直接写出算式的 `keep` 只接受一个未知量，支持整数加、减、乘、按位异或与括号。每个中间值都检查范围。反推乘法必须能唯一整除，失败不会写入部分目标。关系只约束当前计算，不提供跨线程和持久化事务。详见[关系运算的求解规则](relations.md)。

## 输入输出、借用与作用域

| 形式 | 行为 |
| --- | --- |
| `byte = read;` | 消耗一个输入字节，读到结尾返回 256 |
| `print value;` | 按声明的整数类型输出十进制并换行 |
| `print "你好";` | 输出 UTF-8 字面量并换行 |
| `write value;` | 写入低八位的一个原始字节 |
| `write "你好";` | 原样输出 UTF-8 字面量 |
| `do save(x);` | 执行调用并显式丢弃其结果 |

从 `read` 到 EOF 的循环如果对每个输入独立输出一个结果，原生编译器可能[合并系统读写](optimization.md#逐字节输入与输出)。一组字节按原顺序输出后再读取下一组。不要依赖单次系统调用的大小，特别是在多个进程共享输入、写入失败或终端设置了最小读取长度时。

双引号字符串可以直接输出。单引号表示一个可打印的 ASCII 字节，例如确认输入是数字后可以用 `digit = ch - '0';`。两者都支持 `\n`、`\t`、`\r`、`\"`、`\'`、`\\`、`\0` 和 `\xFF` 形式的转义。常量整数可以直接使用编译期生成的文本。动态整数按需共用格式化代码。

```jalium
buffer bytes[4];

main = {
    bytes[0] -> 40;
    view = bytes;
    value = view[0];
    bytes[0] -> 2;
    value + bytes[0];
}
```

`view` 是只读借用，`value` 是已经取出的整数。把 `view[0]` 的读取挪到第二次写入之后会触发编译错误。在首个函数之前可在顶层声明最多 32 个固定缓冲区。每个至少一个元素，与列表和快照按实际字节数合计最多 1,536 MiB。各自从零开始计数。未标类型的缓冲区按字节寻址，写入时取低八位。所有访问都检查所属缓冲区的边界，原生越界退出 71，Wasm 触发陷阱。

## TCP

`tcp.listen(tcp.loopback, 0)` 在回环地址申请监听端口。`tcp.recv(client, edit block)` 显式借用可写字节，`tcp.send(client, block[0..n])` 只读借用。读写都可能只完成一部分，先检查 `tcp.again` 和 `tcp.error`。参见[网络接口与用例](network.md)。

## 只读文本与内容比较

双引号产生只读字节序列。字面量可以在顶层、模块或函数内命名，和切片一样传给 `[u8]` 参数。源码中的文字按 UTF-8 编码，`\xFF` 等转义可直接指定任意字节。`.size`、下标和范围按字节计算，没有额外的零结尾。比如 `"你好".size` 等于 6。

```jalium
prefix = "name=";

show(line:[u8]) = {
    line.size < prefix.size => 1;
    line[0..prefix.size] != prefix => 1;
    print line[prefix.size..line.size];
    0;
}

main = show("name=Jalium");
```

`print` 可以输出整段字节并换行，`write` 保留原样。两者都是语句，直接跟参数。`write "Hi";` 合法，`write("Hi");` 会报错。表达式内部仍能用括号控制优先级。

字节、整数、布尔和记录序列都支持 `==`、`!=`。两端元素类型必须相同。比较长度和内容，空序列之间相等。计算右边时左边仍被借用，不能同时改写。在 [JAS 汇编器](../compiler/assembler.jal)里查找符号时，`names[start..start + word.size] == word` 就能比较名字。

若需要修改内容，可以显式复制。以下程序保留原文，把副本首字节改成大写。普通赋值保留只读借用，不能把字面量交给 `edit` 参数或作为可写目标。

```jalium
list letters;
word = "jalium";

main = {
    letters -> copy word;
    letters[0] -> 'J';
    print letters;
    word == "jalium" => 0;
    1;
}
```

[模板替换](../examples/substitute.jal)演示如何在同一块输入上比较多个片段并输出未修改的部分。

## 定长数组和记录字段

```jalium
record Clip(track, start, duration, offset);
buffer clips[32]:Clip;
buffer undo[32]:Clip;
buffer counts[8]:u32;

main = {
    clips[0] -> Clip(2, 10, 50, 100);
    copy clips into undo;
    first = clips[0];
    clips[0].duration -> 20;
    clips[1] -> Clip(first.track, first.start + 20, first.duration - 20, first.offset + 20);
    counts[first.track] -> 2;
    print counts[2];
    print clips[1].offset;
    print undo[0].duration;
    0;
}
```

这个例子把一段长度为 50 的素材切成两段，依次输出 2、120 和 50。[完整时间线示例](../examples/timeline.jal)还处理吸附、重叠和撤销。

- `clips.size` 是 32 个元素。每个字段占 4 字节，按声明顺序紧密排列，以上三组数据共占 1,056 字节。元素类型必须已经声明，可使用模块限定名。
- `first = clips[0];` 取出一条记录的值。修改数组不会改变 `first`。`view = clips;` 借用整个数组，仍须遵守最后一次使用之前不能冲突修改的规则。
- 数组写入从左到右求值，下标和每个右侧表达式各求值一次。整条记录先算出全部字段，检查下标，再写入。下标越界时不写任何字段，之前表达式已经产生的输入输出或其他副作用不会回滚。
- `copy clips[1..3] into undo[4];` 复制两条完整记录。两端必须是相同元素类型，含义相同但名称不同的记录也不能混用。带类型的数组不能再写 `:le32` 或直接做字节流读写。
- 标量参数 `n:u32` 可以简写成 `n`。声明记录参数时保留类型名。

## 列表和禁止动态分配

需要手动分配、扩缩和释放字节块时，使用 [Std.Memory.Heap](stdlib-streams.md#显式管理堆块)。文件和内存中的顺序读写可使用 [Std.IO.Stream](stdlib-streams.md)。

[Std.Collections](stdlib.md#自动扩容与固定容量集合) 提供可返回的托管列表、栈、环形队列、字典和集合。它们支持自动扩容、固定容量、只读借用和显式复制。下文说明语言内置的列表声明。

```jalium
record Change(before, after);
list history:Change;
list pending[2]:u32;

queue(value) noalloc = {
    pending[] -> value else false;
    true;
}

main = {
    history[] -> Change(10, 42) else 75;
    !queue(history[0].after) => 75;
    history.size -> 0;
    print pending[0];
    0;
}
```

程序打印 42。追加一条记录只需写 `history[] -> Change(10, 42);`。上例的 `else 75;` 明确处理空间不足。`queue` 把能否入队作为布尔值返回，调用者可以自行选择如何处理失败。[撤销与重做](../examples/history.jal)展示了怎样在两个列表之间移动记录，还能在改变方向时丢弃过期的重做历史。

- `list history:Change;` 从空列表开始，追加时自动使用更多空间。`list pending[2]:u32;` 预留两个元素，最多放两个。省略类型时使用 `u8`，也可以显式写 `:u8`。两种列表的 `.size` 初值均为零，`.limit` 给出这个程序允许的元素总数。只有原列表能读取 `.limit`。
- `items[] -> value else answer;` 先检查能否追加，再计算一次右侧。满容量或 Wasm 扩容失败时，跳过右侧并执行 `else`，已有长度与内容不变。省略 `else` 时，失败会在原生程序退出 71，在 Wasm 触发陷阱。右侧不能经其他调用同时改写目标列表。
- `items.size -> n;` 仅允许缩短或保留长度。右侧遵守普通更新的纯表达式规则。长度缩短后，即使内存还在，删除的元素也无法访问。下标、切片、区间读写和 `copy` 都受当前长度限制。`copy` 不会自动追加。
- 普通赋值和不加 `edit` 的切片参数仍然是只读借用。修改长度或追加与改写已有元素一样，必须等到所有冲突借用最后一次使用之后。
- `noalloc` 写在参数之后、私有状态或等号之前。编译器会检查声明该约束的每个函数，沿直接调用、前向调用和递归检查可能扩容的操作。即使某次运行不会走到追加语句，也会按可能执行处理。报错列出函数路径和列表名。定长列表可以在 `noalloc` 中追加，自动列表可以读取、缩短和原位改写。自动列表和自动快照的整体替换按可能分配处理。检查也覆盖 [Std.Memory 托管存储](stdlib.md#混合所有权与基础存储)的申请、复制和扩容。只读借用和新增共享引用允许在 `noalloc` 中使用。操作系统、宿主输入输出和调用栈不计入该约束。
- 列表、快照与定长数组合计最多 32 个，合计上限为 1,536 MiB。容量按字节计算，包括元素宽度和每个列表的四字节长度头。`buffer data[1073741824];` 和 `buffer words[268435456]:u32;` 各自占 1 GiB，不能在同一程序中同时声明这两个数组。固定存储不足 64 MiB 时，自动列表均分至 64 MiB 为止的剩余空间，保持原有 `.limit`。固定存储达到 64 MiB 时，自动列表均分额外的至多 64 MiB，总容量仍受 1,536 MiB 限制。无法放下一个完整元素时编译失败。原生目标预留零初始化地址区。Wasm 把多个自动列表的实际存储紧挨着放置，按需扩容。增长时可能搬动后面的列表，已有借用仍指向原来的数据。缩短列表保留容量以便复用，不向宿主归还页面。

## 只读快照和整体替换

```jalium
record Clip(start, length);
list clips[32]:Clip;
snapshot undo[32]:Clip;

main noalloc = {
    clips[] -> Clip(10, 50);
    undo -> copy clips;
    clips[0].length -> 20;
    print clips[0].length;
    print undo[0].length;
    clips -> copy undo;
    print clips[0].length;
    0;
}
```

这个程序打印 20、50、50。`undo -> copy clips;` 把当时的记录复制进独立空间，之后改变原数据不会改变快照。读取快照可以用下标、字段、只读切片或函数参数。不能向快照追加、修改下标、改变长度、读入外部数据，或将其用作普通 `copy ... into` 的写入目标。需要更新时显式替换整个快照。快照也可不写容量，例如 `snapshot undo:Clip;`，此时与自动列表一样可能需要扩容。

| 写法 | 对原数据和目标的影响 |
| --- | --- |
| `view = clips;` | 借用，最后一次使用之前阻止冲突修改 |
| `undo -> copy clips[1..3];` | 保存两条独立记录，快照长度变为 2 |
| `clips -> copy undo else 75;` | 恢复整份内容和长度，装不下则保留原状并返回 75 |
| `copy undo into clips[1];` | 只改写已有区间，目标长度不变 |

- 整体替换只接受相同元素类型。列表和快照都能改变有效长度。定长数组要求新数据的长度与原数组严格相等。目标容量不足、长度不符或 Wasm 扩容失败时，`else` 可以读取原有的目标数据。省略 `else` 则按越界处理。
- 源区间先求值并检查，下标错误会立即终止，不进入容量失败的分支。源和目标允许重叠，`clips -> copy clips[1..clips.size];` 会移除非空列表的第一条记录。复制一次完成，没有隐式版本链。每次保存会复制选中区间的全部字节。
- [延迟保存示例](../examples/save.jal)把提交和完成拆成两个命令。输入 `*草稿`、`>`、`*定稿`、`!`、`?` 各一行，输出的是提交时的 `>草稿` 以及仍有未保存修改的 `*定稿`。示例在单线程模拟完成通知，没有实际文件写入或后台任务。

## 借用和独立副本

```jalium
buffer text[8];
buffer saved[8];

replace() = { text[0] -> 'Y'; 0; }

main = {
    text[0] -> 'X';
    original = text;
    copy original into saved;
    prior = saved;
    do replace();
    write prior[0];
    write text[0];
    0;
}
```

程序输出 `XY`。普通绑定 `original = text;` 不复制数据。显式 `copy` 将原内容写到独立的目标缓冲区。`replace` 只改写 `text`，所以 `prior` 仍可使用。如果把最后的 `prior[0]` 改成 `original[0]`，编译器会拒绝这次冲突。

- `text.size` 是声明的容量，这里以字节为单位。视图也可查询大小。
- `copy text[2..6] into saved[1];` 复制四个字节。省略来源范围则复制整个来源，省略目标下标则从零开始。目标必须可写。复制前先从左到右计算三个偏移，全部通过边界检查才开始写入。空区间可以落在末尾。
- `copy text[0..7] into text[1];` 使前七个字节向右移动一位。重叠时以移动前的内容为准。编译器生成分方向复制或 Wasm 的 `memory.copy`，不需要另一份同等大小的临时缓冲区。
- 编译器分别记录每个缓冲区的写入，跟踪循环回到开头时的冲突，并把已完成分析的函数所写入的数据传递给调用者。递归调用、尚未见到定义的调用和互斥分支仍采用保守检查。同一缓冲区的不同区间目前也按同一份数据检查。
- 缓冲区在程序启动时由平台提供零初始化存储。固定容量与自动伸缩的容器仍有区别。

## 只读切片

```jalium
buffer input[4096];

main = {
    n = read into input[0..input.size];
    packet = input[0..n];
    packet.size < 4 => stop 65;
    length = packet[0:le32];
    length != packet.size - 4 => stop 65;
    body = packet[4..packet.size];
    write from body[0..body.size];
    0;
}
```

读入一帧后，`packet` 限定有效输入，`body` 只包含正文。两者都引用同一份字节。多个长度头连在一起的处理见[批量解帧](../examples/slices.jal)。

- `part = data[begin..end];` 从左到右各算一次边界。创建时检查 `begin <= end` 和 `end <= data.size`，允许空切片。每个新切片只保存首尾两个位置，`alias = part;` 复用这两个位置。
- 下标从零重新开始。`part.size` 是元素个数。字节缓冲区、`bool` 数组、`u32` 数组和记录数组共用此写法。四字节读取必须完全位于当前字节切片内。
- `do part[i];` 求值并丢弃结果，仍会执行下标检查。ARM64 发布构建可把这类字节或字读取编译成预取提示，用于提前访问后续要查的数据。硬件可以忽略提示，程序正确性不能依赖它。示例见 [Primes 的批量查询](../stdlib/src/Primes.jal)。
- 嵌套切片、`copy` 的源区间和 `write from` 使用相对位置。即便原数组更长，超出当前切片也会失败。原生越界退出 71，Wasm 触发陷阱。
- 普通绑定得到的切片只能读。可以把内容显式复制到可写缓冲区。通过切片、别名或子切片读取时，编译器都检查原缓冲区是否发生了冲突修改。最后一次使用后，可以再次修改原数据。切片可作为参数传递，不能作为函数返回值逃出调用。

## 把切片交给函数

```jalium
buffer bytes[4096];

checksum(data:[u8]) = {
    sum := 0;
    each byte in data {
        sum -> (sum + byte) & 255;
    }
    sum;
}

main = {
    n = read into bytes[0..bytes.size];
    print checksum(bytes[0..n]);
    0;
}
```

`checksum` 可以接受任意字节缓冲区和切片。函数签名里的 `[u8]` 表示只读字节序列，`[u32]` 表示整数序列，`[bool]` 表示布尔序列，`[Geometry.Size]` 表示同一记录类型的序列。长度来自参数，调用者不用重复传入，传整数组和传子区间都不复制内容。这里的 `u8` 仅用于描述字节序列，读取一个字节仍得到整数。

```jalium
buffer counts[3]:u32;

sum(values:[u32], total) = {
    values.size == 0 => total;
    next values[1..values.size], total + values[0];
}

main = {
    counts[0] -> 19;
    counts[2] -> 23;
    print sum(counts, 0);
    counts[2] -> 0;
    0;
}
```

每轮 `next` 把剩余区间与新的累计值一起交给下一轮。最后打印 42，返回后可以继续修改 `counts`。

- 接受只读序列的函数须先定义再调用。仍可将序列转交其他函数，或从中返回一个独立的记录值。
- 从传入的实参求值完毕到调用结束，后续参数和被调用函数都不能写它的原缓冲区。通过其他函数间接写入同样会被拒绝。未解析的调用和递归仍采用保守判断。
- 写入不同的缓冲区不受影响。`copy values[1..3] into saved;` 可以从参数保留一个独立副本。

## 显式修改切片

```jalium
buffer bytes[6];

fill(edit dst:[u8], value) noalloc = {
    dst.size == 0 => 0;
    dst[0] -> value;
    next edit dst[1..dst.size], value;
}

main noalloc = {
    do fill(edit bytes[1..5], 42);
    print bytes[0];
    print bytes[1];
    print bytes[5];
    0;
}
```

输出依次为 0、42、0。看调用就能知道修改范围。每轮 `next` 只交出尚未处理的部分。循环不复制底层数据，也不增长调用栈。

- 修改权在形参和实参两端都写 `edit`。可传入可写数组、列表已有的元素或当前可写参数的一段。长度固定，函数不能追加、缩短列表或替换一整份快照。修改参数仍支持读取、下标写、记录和字段写、`copy ... into`，字节参数还支持 `read into` 和 `:le32`。
- 普通绑定 `part = dst;` 得到只读借用。别名、只读形参、快照不能加上 `edit` 取得修改权。需要保留修改前的值时，先取出单个值或显式复制。
- 实参按顺序求值。写下 `edit bytes` 后，到调用返回为止，后续实参和被调函数不能通过其他路径读写 `bytes`。编译器也检查间接调用。当前按整份存储判断冲突。同一数组的两段即使互不重叠，也要分次借出。[原地旋转](../examples/rotate.jal)用三次区间反转实现。
- 每个函数最多有 32 个可写参数，仍受总槽数限制。先定义函数再调用。进入下一轮时，`next` 可以缩小区间，不能把两个可写参数的存储对调。调用失败不会撤销已经发生的修改。越界写在这次写入前失败。

## 边界判断和提前退出

```jalium
main = {
    n = read;
    n == 256 or n == 0 => stop 65;
    when n < 10 and 100 % n == 0 { print n; }
    print classify(n);
    0;
}

classify(n) = {
    n < 10 => 1;
    n < 100 => 2;
    3;
}
```

`and` 与 `or` 的两侧必须是布尔值，左侧足以决定结果时不执行右侧。`stop` 直接结束整次程序运行，包括外层调用。普通答案只结束当前定义。调用 `classify(n)` 时可以在后面再定义函数。

二进制协议中的短标记也可按字节序直接写出。前缀 `le` 或 `be` 紧挨双引号，取 1 至 4 个字节并在编译时转换成整数。`le"AB"` 是 `0x4241`，`be"AB"` 是 `0x4142`。长度按转义后的 UTF-8 字节数计算。下面的函数直接比较原始文件头。

```jalium
buffer header[4];
main = {
    read into header[0..header.size] != 4 => 65;
    header[0:le32] == le"RIFF" => 1;
    0;
}
```

十进制、十六进制和二进制都支持数字之间的下划线。例如 `4_096`、`0x1000` 和 `0b1_0000_0000_0000` 表示相同的整数。前缀后必须有数字。超过 `0xffff_ffff` 的字面量会报错。

## 断言和带名字的退出位置

```jalium
mark(n) = { print n; 0; }

main = {
    assert 5 > 0;
    label done {
        print 1;
        defer mark(2);
        jump done;
        print 99;
    }
    print 3;
    0;
}
```

依次打印 1、2、3。`jump done;` 离开当前包围它的 `label done { ... }`，按逆序执行沿途已登记的 `defer`，从右花括号之后继续。也可以用 `条件 => jump done;` 离开多层循环。标签只在该块内可见，不能从外面跳入、回跳到任意一行、跨过独立的局部结果或跳到另一函数。

`assert 条件;` 要求布尔表达式。开发版和发布版都求值一次，条件为真时继续，为假时立即以 57 结束程序，行为与 `stop 57;` 一致。失败后不会执行后续语句或清理函数，`catch` 也不会接管。需要可恢复错误及清理时，使用带 `?` 的函数和 `fail`。

## 失败、传播和恢复

```jalium
byte()? = {
    n = read;
    n == 256 => fail 65;
    n;
}

word()? = byte()? * 256 + byte()?;

main = {
    value = word() catch code => code;
    print value;
    0;
}
```

这个程序读两个字节。输入 1 和 2 时打印 258。输入截断时，`byte` 返回错误码 65，`word` 立刻把这个错误返回给调用者，`main` 用错误码作为这次读取的替代值。若要在失败时结束程序并返回错误码，可把读取一行换成 `value = word()?;`。成功路径继续打印，失败路径跳过打印。

- 函数在参数后用 `?` 声明失败通道，例如 `parse(data:[u8])? noalloc = ...;`。调用者必须显式处理，不允许静默丢弃。先定义可能失败的函数再调用。成功值支持整数、布尔值和记录。失败码是非零的 `u32`。`fail 0;` 编译失败，运行时计算出零会触发检查错误。
- `fail code;` 从当前函数返回错误，包含它在局部结果或循环内部的情况。`call()?` 在成功时给出值，失败时直接从当前函数返回，后面的参数和动作不再求值。已经产生的副作用保留。传播只能发生在声明可能失败的函数或入口 `main`。入口直接返回错误码，宿主可能只保留退出码的低八位。
- `call() catch name => expression` 仅在失败时计算替代值。`name` 是本次失败码，仅在这个表达式内可读。替代值与正常结果类型必须一致。要继续对恢复后的值做运算，可以写 `(word() catch code => 0) + 1`。`stop` 仍会结束整个程序，`catch` 不拦截 `stop` 或越界。
- [数据包示例](../examples/packets.jal)区分帧边界的正常输入结束和帧内的截断错误。[自举汇编器](../compiler/assembler.jal)在解析数字、扫描名字和汇编整份源码时逐层传播错误。

## 离开作用域时清理

```jalium
mark(n) = { print n; 0; }

work()? = {
    n := 1;
    defer mark(n);
    n -> 2;
    when true {
        defer mark(n);
        defer mark(3);
    }
    fail 65;
}

main = {
    code = work() catch error => error;
    print code;
    0;
}
```

依次打印 3、2、1、65。读到 `defer mark(n);` 就算出参数并保存，离开当前花括号时才调用 `mark`。同一个块里后登记的先执行。第一个调用保存了 1，后续对 `n` 的修改不影响它。

- 先算好结果、错误码或下一轮的输入，再清理正在退出的各层作用域。普通结果、提前给出的答案、`next`、`fail` 和 `?` 传播都会执行清理。`each` 每轮分别清理。没有进入的分支不登记。只结束局部块不会触发外层的清理。
- 清理函数须先定义，不能声明为可能失败。结果会被丢弃。实参从左到右求值一次，可以使用 `?`。如果求值中途失败，只执行此前已经登记的清理。
- 标量和记录按值保存。切片保存区间，借用一直有效到调用完成。`defer reset(edit data);` 会独占借用 `data`，本块剩下的代码不能再读取或修改它。清理函数也受 `noalloc` 检查。
- `stop` 和运行时陷阱会直接终止执行，跳过尚未执行的清理。需要返回给调用方并清理时，选择显式失败。

[路径遍历](../examples/paths.jal)用 `defer restore(path.size);` 在递归返回时恢复原路径。每个节点由一个大写字母和一个表示子节点数量的数字组成。下面的输入依次打印 `A/B/C`、`A/D` 和 `E`。截断输入返回 65，超过 32 层返回 75。已输出的完整路径会保留。

```sh
printf 'A2B1C0D0E0' | ./jal run examples/paths.jal
```

## 按字和按范围操作

```jalium
buffer bytes[8];
main = {
    bytes[1:le32] -> 0x1234_5678;
    print bytes[1];
    print bytes[1:le32];
    0;
}
```

`bytes[i:le32]` 从字节偏移 `i` 开始，以小端顺序访问四个字节，允许非对齐。以上先打印 120，再打印 305419896。索引只求值一次，四个字节必须都在缓冲区内。

```jalium
// Copy an arbitrary byte stream with a bounded working set.
buffer bytes[4096];

main [n = read into bytes[0..4096]] = {
    write from bytes[0..n];
    n < 4096 => 0;
    next read into bytes[0..4096];
}
```

[流复制示例](../examples/copy.jal)每次最多读取 4,096 字节。`read into` 尝试填满指定范围，到达输入末尾时返回实际读取的字节数。`write from` 输出已有的字节，允许从只读视图输出。范围左端包含、右端排除，必须满足起点不大于终点，终点不超过缓冲区长度。空范围不触发输入输出。两端依次求值，范围通过检查后才开始传输。

对进程独占读取、运行期间内容与长度保持不变的普通文件，可以用 `read file into data[0..data.size]`。它从标准输入当前位置读取，返回实际字节数，后续读取从已读取区间的末尾继续。宿主不得同时移动这个文件描述符的偏移、修改或截短源文件。文件截短可能导致访问映射页时进程被系统终止。普通流或会变动的文件应继续用 `read into`。

macOS ARM64 原生发布构建可以把符合条件的整页范围映射到数组。只有编译器证明该次输入是数组唯一的写入、读取点最多执行一次，且数组没有可能写入的别名时，才使用只读共享映射。其余可映射情形使用私有写时复制，数组写入不会改动文件。当前要求起止下标可静态确定、目标是定长字节数组、读取至少 1 MiB，目标地址、长度和文件偏移按 16 KiB 对齐，文件中还剩足够的字节。短文件、管道、未对齐范围、无法映射的输入及其他目标走普通读取路径。见[完整归档规划程序](../benchmarks/resident/plan.jal)。

需要一收到数据就处理时，用 `read once into`。它在第一次成功读取后立即返回实际字节数，即使缓冲区还有空间。它仍可能等待第一批数据。非空区间返回零表示输入结束，短读后可以继续读。空区间总是返回零。原生端遇到输入错误时以 73 退出，受中断打断的系统调用会重试。Wasm 的输入接口一次提供一个字节，因此一次最多返回 1。修改只读视图或与仍在使用的借用冲突时，编译器拒绝读取。

```jalium
buffer part[4096];
main [count = read once into part[0..part.size]] = {
    count == 0 => 0;
    write from part[0..count];
    next read once into part[0..part.size];
}
```

[连续记录示例](../benchmarks/community/R15-stream.jal)保留不完整的尾部。每帧收到 256 对整数就能响应。下一帧失败时，上一帧的输出也会保留。

## 语法和类型边界

- 源文件用 UTF-8。标识符使用 ASCII 字母、数字、下划线，首字符不能是数字。`//` 引入行尾注释。空行和独立注释不改变层次。
- 多语句定义必须写花括号。顶层单表达式定义、`buffer`、`list`、`snapshot`、`record`、`role` 和 `rule` 必须以分号结束，包括文件末尾，例如 `square(x) = x * x;`。
- `main` 没有外部参数，结果必须是 `u32`。不带类型声明的函数参数使用 `u32`。独立循环状态从初值推断。记录参数按字段数占用整数槽。普通函数和局部定义可返回数值、布尔值、记录、对象或角色，所有结果路径类型必须一致。允许直接递归。递归调用早于第一个可推断的结果时，返回类型按整数处理。规则需先定义后使用。函数允许前向调用和相互递归。在定义之前被调用的函数按 `u32` 结果检查，所有调用的参数数量必须一致。带布尔参数或返回布尔值的函数应先定义再使用。
- 机器字 `u32` 的范围是 0 至 4,294,967,295。其他类型见[定宽数值和类型推断](#定宽数值和类型推断)。[加、减、乘和一元负号默认检查每个中间结果](#默认溢出检查)。失败的右侧不写回目标，先前已完成的独立语句仍然有效。
- `+%`、`-%`、`*%` 与对应普通运算符同优先级，按结果位宽回绕。例如 `0 -% 1` 得到 4,294,967,295。整数除法向零截断。带 `?` 的函数遇到整数除零或对零取余时返回 76。整数与布尔值不隐式转换。布尔值支持相等、不等和逻辑取反。
- 从低到高的优先级依次为 `or`、`and`、按位或、按位异或、按位与、相等与不等、大小比较、移位、加减、乘除与取余、一元运算。二元运算同级左结合，移位计数按左值位宽取模。
- `stop`、`next`、`when`、`each`、`defer`、`do`、`print`、`fit`、`edit` 和 `keep` 在语句开头按上下文识别。已有同名声明优先，建议避免重名。
- 自托管编译器的单次输入源码和增量会话各最多 33,554,424 字节。每个名字最多 127 字节，最多 16,384 个不同名字。参数、局部绑定、循环索引、上限、清理动作保存的参数、对象接收者、提案和关系临时量共同受 127 个槽的限制。编译器另留一个临时槽处理宽记录的错误码。表达式和块共用 128 层嵌套预算。自托管版本使用最多 12 MiB 的指令和字面量共享区，采用[大源码布局](bootstrap.md)时该区按档缩小，解析阶段至少保留 5.75 MiB。输出区为 23 MiB。会话还要为每条指令保留标签，源码与指令不能同时占满各自的上限。J0 种子另受 3 MiB 源码、2.5 MiB 后端指令和最多 2 MiB 输出的限制。较大的中间指令表和输出共用工作区，不能同时占满。`jal check` 只验证前端。
- 本版本是可执行的语言子集。内置文本索引按字节计数，按字素簇或码点查找和切片请用 [Std.Text](stdlib.md#文本与存储)。尚未支持返回借用序列、函数级类型推断式泛型及任意对象的动态分配。普通递归继续使用机器栈。

## 从示例读到自举代码

[预订账本](../examples/orders/)用三个文件组织模块、记录和关系。[数据流重同步](../examples/resync.jal)支持跨块读入和损坏恢复。[帧校验](../examples/frames.jal)和[数据包计数](../examples/packets.jal)使用同一种状态循环，分别在校验失败或成功时提前进入下一轮。[JAS 汇编器](../compiler/assembler.jal)用同样的形式跳过注释、维护符号表和回填引用。[J0 运行器](../runtime/j0.jal)的每条指令用 `next` 同时更新程序计数器、输入输出位置和两个栈顶。

## 设计参照

[Haskell 的定义与守卫](https://www.haskell.org/onlinereport/haskell2010/haskellch4.html)和 [Clojure 的 loop 与 recur](https://clojure.org/reference/special_forms)分别展示了有条件的定义和在当前调用内重绑定输入。Jalium 在同一份定义上组合了结果作用域、私有循环状态和可反推的关系更新。是否更易读、是否更适合从零手写复杂系统，需要开发者实际阅读和计时测试。
