# 对象、试算与联合提交

对象和方法保留在 Jalium 内部。给原生宿主使用时，可在顶层写一个 `export` 函数，在函数内创建对象、处理失败并返回标量。跨调用保存的状态交给宿主管理，见[数据生命周期](interop.md#数据生命周期与错误)。

在 Jalium 中，读方法就能看出它会产生什么。读调用处就能看出哪些值会被修改。

```jalium
object Counter(value) {
    current() = value;
    add(n) -> { value -> value + n; }
}

main noalloc = {
    count := Counter(40);
    print count.add(2).current();
    print count.current();
    edit count.add(1).add(1);
    print count.current();
    0;
}
```

依次打印 42、40、42。`add` 写了一次，既可以试算，也可以真正提交。省略 `edit` 时会得到新值，原值仍然可读。`edit` 后的链从左到右连续更新同一份提案。

| 读到的写法 | 可以推断的行为 |
| --- | --- |
| `object Counter(value)` | 按声明顺序构造，字段仅在自己的方法里可见 |
| `current() = value;` | 观察对象，按值返回结果 |
| `add(n) -> { … }` | 用私有状态计算新对象，走到块尾时自动返回全部新状态 |
| `part := Counter(40);` | 允许后续提交。用 `=` 绑定的值只读 |
| `nextValue = part.add(2);` | 创建独立结果，`part` 不变 |
| `edit part.add(2);` | 成功后写回 `part` |
| `pay(n)? -> { … }` | 可能以非零状态码失败，需要调用方处理 |

## 让对象根据同一条规则反推不同字段

时间线上的一个片段有三个量，分别是起点、帧数与每帧占用的刻度。要保证终点不动，裁切时需要算帧数，调整长度时需要算起点，变速时需要算每帧刻度。下面三个方法共用一条终点公式。

```jalium
object Clip(start, frames, ticks) {
    edit {
        keep start + frames * ticks else fail 41;
        frames == 0 => fail 42;
    }

    first() = start;
    count() = frames;
    step() = ticks;

    cut(at)? -> { keep start -> at, frames -> ?; }
    resize(n)? -> { keep frames -> n, start -> ?; }
    retime(n)? -> { keep frames -> n, ticks -> ?; }
}

main noalloc = {
    clip := Clip(100, 15, 4);
    print clip.cut(112)?.count();
    print clip.count();

    edit clip.cut(112)?;
    print clip.resize(8)?.first();
    print clip.retime(8)?.step();

    offGrid = {
        edit clip.cut(113) catch code => code;
        0;
    };
    print offGrid;
    print clip.first();

    edit clip.retime(8)?;
    print clip.count();
    print clip.step();
    0;
}
```

运行 `./jal run examples/clip.jal --release`。程序开始时终点为 `100 + 15 * 4 = 160`。下表中状态依次为起点、帧数、每帧刻度。

| 操作 | 计算过程 | 打印值 | 已提交状态 |
| --- | --- | --- | --- |
| 试算 `cut(112)`，再读原对象 | `(160 - 112) / 4` 得到 12 帧 | 12、15 | 100、15、4 |
| 提交 `cut(112)` | 终点仍为 160 | 无 | 112、12、4 |
| 试算 `resize(8)` | 保持每帧 4 个刻度，起点为 `160 - 8 * 4` | 128 | 112、12、4 |
| 试算 `retime(8)` | 保持起点 112，每帧占 `(160 - 112) / 8` 个刻度 | 6 | 112、12、4 |
| 尝试提交 `cut(113)` | 47 不能被 4 整除，捕获错误后读出起点 | 41、112 | 112、12、4 |
| 提交 `retime(8)` | 读出新帧数与每帧刻度 | 8、6 | 112、8、6 |

`?` 的位置决定它的作用。在方法签名 `cut(at)?` 里，它标出可能失败的操作。在 `frames -> ?` 里，它指定待求字段。在 `edit clip.cut(112)?;` 末尾，它把失败交给调用者。

### 反推一个字段的边界

- 只求一个字段时写 `keep 字段 -> 新值, 待求字段 -> ?;`。待求字段可以放在列表的任意位置。编译器要求它在对象所有 `keep` 公式中恰好出现一次。找不到、在两条公式里出现、或在一条公式里出现两次都会报错。
- 这条语句只能写所选公式中的私有 `u32` 字段。每个字段最多写一次。右侧可以用当前字段、参数、局部整数、常量、命名 `rule`、括号、加减乘和按位异或。所有右侧读取本条语句开始时的值，计算成功后一起更新。
- 要保持的结果取自**本次方法调用的入口**。例如先写了 `start -> at;`，随后写 `keep frames -> ?;`，仍然用进入方法时的终点计算帧数。中途已修改而本条没有列出的字段保留当前值。方法链的下一步以刚得到的对象为入口。
- 原公式、右侧和反向计算都检查每一步的整数范围。反推乘法要求因数非零且整除。解不出来时，默认使用相应对象公式中的直接整数错误码或整数常量。公式用动态表达式计算错误码时，要给反推失败单独写后备分支，例如 `keep start -> at, frames -> ? else fail 43;`。
- 反推成功后，方法还能继续计算。对象的其余规则仍检查最终结果。例如 `cut(160)` 可以精确算出零帧，却违反第二条规则，因此失败码是 42。显式求解的错误在该语句处处理，成功退出方法时才检查其余条件。
- [编译器](../compiler/self/40-relations.jal)在编译时确定逆运算顺序。生成的程序不搜索候选值。如需直接用数值验证同一关系，见[关系求解](relations.md)。

## 两条公式同时求出两个字段

[Reel](../examples/reel.jal) 有两项固定的总量。片段结束在刻度 `100 + 15 × 4 = 160`。缓存里有 15 字节空闲，每帧占 3 字节，总容量为 `15 + 15 × 3 = 60`。把起点、帧数或空闲量中的任意一个交给使用者指定，另两个就能依次算出来。

```jalium
object Reel(start, frames, ticks, stride, free) {
    edit {
        keep free + frames * stride else fail 52;
        keep start + frames * ticks else fail 51;
    }

    first() = start;
    count() = frames;
    available() = free;

    trim(at)? -> { keep start -> at, frames -> ?, free -> ?; }
    resize(n)? -> { keep frames -> n, start -> ?, free -> ?; }
    reserve(n)? -> { keep free -> n, frames -> ?, start -> ?; }
}

main noalloc = {
    clip := Reel(100, 15, 4, 3, 15);
    preview = clip.trim(112)?;
    print preview.count();
    print preview.available();
    print clip.available();

    edit clip.trim(112)?;
    print clip.resize(8)?.available();
    print clip.reserve(36)?.first();

    rejected = {
        edit clip.trim(76) catch code => code;
        0;
    };
    print rejected;
    print clip.first();
    print clip.count();
    print clip.available();
    0;
}
```

运行 `./jal run examples/reel.jal --release`。每一行打印一个整数。

| 代码 | 先算什么 | 再算什么 | 输出 |
| --- | --- | --- | --- |
| `preview = clip.trim(112)?` | 帧数为 `(160 - 112) / 4 = 12` | 空闲 `60 - 12 × 3 = 24` 字节 | 预览 12、24，原值 15 |
| `edit clip.trim(112)?` | 同上 | 三个字段一起写回 | 无 |
| `clip.resize(8)?` | 空闲 `60 - 8 × 3 = 36` 字节 | 起点 `160 - 8 × 4 = 128` | 36 |
| `clip.reserve(36)?` | 帧数为 `(60 - 36) / 3 = 8` | 起点 `160 - 8 × 4 = 128` | 128 |
| `edit clip.trim(76)` | 帧数为 `(160 - 76) / 4 = 21` | 需要 63 字节，容量只有 60 | 52，随后读出 112、12、24 |

这里的 `frames` 同时出现在两条公式中。当 `trim` 把起点给定后，第二条公式只剩下帧数未知，编译器先用它算帧数，再代入第一条。对于 `reserve`，第一条公式先给出帧数。对于 `resize`，两条公式都能直接计算。

### 编译器如何决定顺序

1. 收集所有提到待求字段的对象公式。公式数量必须等于 `?` 的个数。每个显式写入的字段都要出现在这些公式中。
2. 按声明顺序找出第一条只剩一处未知量的公式。生成检查和逆运算，把结果交给后续公式。若找不到，编译器报错。交换赋值列表的书写顺序不会改变求解顺序。
3. 每条公式从方法入口读出它要保持的总量。所有显式右侧读取本条语句执行前的值。求出的结果只参与后续求解，全部成功后才写入这次提案。
4. 默认使用求解失败的那条公式的常量错误码。显式右侧的算术错误使用最先求解的公式的错误码。可在列表末尾统一写 `else fail 59;`。有动态错误码时必须给出后备处理。后续代码和其余对象检查仍可拒绝提案。

例如，只给出 `keep a+b` 就同时要求 `a -> ?, b -> ?`，缺少一条公式。即使再加上 `keep a*b`，两条公式都同时依赖两个未知量，仍然会在编译期拒绝。当前求解器只处理能逐项反推的整数关系。它在编译时排好顺序，运行时只剩对应的整数运算、检查和分支。[测试](../tests/reel.mjs)还覆盖带角色的子对象、条件分支、重复编辑、31 个待求字段及错误后的原值。

## 写一次规则，检查每个方法的结果

分配项目工时有两种操作。`split` 重新划分三项工时，`grant` 从机动时间中取出一部分拨给开发。两种操作都要保留总工时，机动时间至少留 5 小时。

```jalium
object Plan(build, review, spare) {
    edit {
        keep build + review + spare else fail 41;
        spare < 5 => fail 42;
    }

    available() = spare;
    assigned() = build + review;

    split(a, b, rest)? -> {
        build -> a, review -> b, spare -> rest;
    }
    grant(n)? -> {
        n > spare => fail 43;
        build -> build + n, spare -> spare - n;
    }
}

main noalloc = {
    plan := Plan(60, 30, 10);
    print plan.grant(4)?.available();
    print plan.available();

    wrong = {
        edit plan.split(65, 30, 6) catch code => code;
        0;
    };
    print wrong;

    low = {
        edit plan.grant(6) catch code => code;
        0;
    };
    print low;
    print plan.available();

    edit plan.grant(4)?;
    print plan.assigned();
    print plan.available();
    0;
}
```

运行 `./jal run examples/budget.jal --release`。完整源码见[工时分配](../examples/budget.jal)。

| 操作 | 检查结果 | 已提交的开发、评审、机动工时 |
| --- | --- | --- |
| 试算拨给开发 4 小时 | 试算剩 6，原计划仍剩 10 | 60、30、10 |
| 重新分成 65、30、6 | 总计 101，拒绝并返回 41 | 60、30、10 |
| 拨给开发 6 小时 | 总计 100，机动工时只剩 4，返回 42 | 60、30、10 |
| 拨给开发 4 小时 | 成功。已分配 94，机动 6 | 64、30、6 |

对象开头的 `edit { … }` 把规则放在拥有状态的对象里。新增一个修改方法时，同一组规则也会检查它。调用者可以在具体的联合提交处再写一组跨对象的检查。

- 共享检查块放在第一个方法之前，最多一个。所有转换方法都必须在 `->` 前标出 `?`，观察方法保持普通写法。参数构造和只读查询不会运行这些检查。初始值有要求时，应另写检查初值的工厂函数。
- `keep` 对照方法调用前后的私有 `u32` 字段和子对象的整数观察结果。允许常量、括号、命名 `rule`、加减乘和按位异或。算式中每一步都检查范围，两侧都要有效且相等。至少要用一个字段。普通条件读取新字段，按顺序检查，首个失败决定错误码。方法主动失败时跳过共享检查。
- 返回提案的所有成功路径都经过检查，包括用条件提前返回完整对象、通过角色调用、嵌套调用和试算。方法链中每一步都要通过。例如先让机动时间降到 4 再补到 6，第一步就会失败。若中间值无效而最终分配合法，应把这次变化写进同一个方法。
- 方法里的普通整数运算逐步检查溢出。`grant` 先检查 `n > spare`，避免把下溢误当成大量可用工时。`keep` 能检查的是它自己的算式。
- 编译器为每种对象生成一份共享检查，按需保存 `keep` 和 `before` 提及的旧字段，同一字段重复使用也只计一次。检查需要的旧字段、新状态和临时结果共用 127 槽上限。

## 让子对象参与父对象的公式

[缓存示例](../examples/capacity.jal)里有视频和音频两条轨道。轨道知道一帧占多少字节。缓存只通过 `size()` 查询用量，负责保证总容量不变。

```jalium
object Track(frames, stride) {
    size() = frames * stride;
    resize(n)? -> {
        stride != 0 and n > 0xffff_ffff / stride => fail 52;
        frames -> n;
    }
}

object Cache(free, video:Track, audio:Track) {
    edit {
        keep free + video.size() + audio.size() else fail 51;
    }

    available() = free;
    used() = video.size() + audio.size();

    resize(pictures, samples)? -> {
        edit video.resize(pictures), audio.resize(samples)?;
        keep free -> ?;
    }
}

main noalloc = {
    cache := Cache(60, Track(6, 5), Track(5, 2));
    print cache.resize(8, 5)?.available();
    print cache.available();

    edit cache.resize(9, 6)?;
    print cache.available();

    rejected = {
        edit cache.resize(20, 6) catch code => code;
        0;
    };
    print rejected;
    print cache.available();
    print cache.used();
    0;
}
```

运行 `./jal run examples/capacity.jal --release`，输出依次为 `50 60 43 51 43 57`，每项各占一行。

| 操作 | 视频字节 | 音频字节 | 剩余字节 | 结果 |
| --- | ---: | ---: | ---: | --- |
| 初始值 | 30 | 10 | 60 | 总容量 100 |
| 试算 `resize(8, 5)` | 40 | 10 | 50 | 只在返回值中生效，原缓存仍剩 60 |
| 提交 `resize(9, 6)` | 45 | 12 | 43 | 两条轨道一起更新 |
| 申请 `resize(20, 6)` | 45 | 12 | 43 | 共需 112，返回 51，保留上次的 57 字节 |

`keep free -> ?;` 从方法入口时的总容量反推 `free`。右侧已知的两项来自刚调整过的轨道。若改了某条轨道的存储格式，只要 `size()` 仍能正确报告用量，缓存里的公式可以保持原样。

- 子对象或角色提供无参数、不可失败、返回 `u32` 的观察方法。它可以读取多个字段，返回常量，或者按具体类型计算。不能从这里修改子对象，也不能把观察方法当作未知量。
- `keep` 的范围检查止于方法边界。示例由 `Track.resize` 检查乘法上限并用 52 拒绝超大帧数。初始构造也应给出有效的帧数和步长。
- 当父对象的每个字段都是对象或角色时，`keep sum(.amount()) else fail 43;` 对**全部直接子对象**各求一次 `amount()` 后相加。含多个字段或角色标签的子对象也只算一次。混合标量与子对象时，像 `Cache` 一样明确列出所用项。写在联合提交的检查块内时，`sum` 的范围是[本次提交的参与者](#数组中的对象也能一起提交)。

## 对照新旧状态

一次汇报会同时改变编码进度和上传进度。每个阶段的总任务量固定，已完成数不能倒退。此外，上传不能超过编码，每次汇报的上传增量不能大于 10。前两条要求放在 `Progress`，后两条放在 `Pipeline.report` 的联合提交处。

```jalium
object Progress(done, pending) {
    edit {
        keep done + pending else fail 41;
        done < before(done) => fail 42;
    }

    count() = done;
    left() = pending;
    mark(n)? -> { keep done -> n, pending -> ?; }
}

object Pipeline(encode:Progress, upload:Progress) {
    ready() = encode.count();
    sent() = upload.count();
    remaining() = upload.left();

    report(a, b)? -> {
        edit encode.mark(a), upload.mark(b) {
            upload.count() > encode.count() => fail 43;
            upload.count() - before(upload).count() > 10 => fail 44;
        }?;
    }
}

main noalloc = {
    job := Pipeline(Progress(80, 20), Progress(75, 25));
    print job.report(90, 85)?.sent();
    print job.sent();

    tooFast = {
        edit job.report(90, 88) catch code => code;
        0;
    };
    print tooFast;
    print job.ready();

    edit job.report(90, 85)?;
    print job.ready();
    print job.sent();
    print job.remaining();
    0;
}
```

运行 `./jal run examples/pipeline.jal --release`。示例只维护计数，没有实际执行媒体编码或网络上传。

| 调用 | 读取和检查 | 打印值 |
| --- | --- | --- |
| 试算编码 90、上传 85 | 增量 10 允许，原任务的上传进度仍为 75 | 85、75 |
| 提交编码 90、上传 88 | 增量 13 过大，编码和上传都不写回 | 44、80 |
| 提交编码 90、上传 85 | 两个阶段一起提交。上传阶段自动推得还剩 15 | 90、85、15 |

- 对象开头的检查块中，`done` 是提案值，`before(done)` 是这一次**方法调用入口**的值。一条方法链中的每个方法都有自己的入口。如果先从 30 增加到 40，再改到 39，第二步仍然会因倒退而失败。
- 联合提交的检查块中，`upload` 是本次提案，`before(upload)` 读取**整次提交之前**的对象。参与者写成 `rows[i].mark(85) as stage` 时使用 `before(stage).count()`。它复用第一次求得的地址，也遵守字段的私有性。
- 参数限一个名字。对象规则可使用标量、记录、对象和角色字段。联合检查可使用参与者或其显式别名，不能任意追溯普通局部变量。可以在条件或 `fail` 的错误码表达式中读取。`keep` 本身已对照两份状态，内部使用它自己的关系语法。
- `before` 用于对象检查、联合检查和联合提交中后续参与者的表达式。已绑定的同名标识符仍按普通名字解析。重复读取同一旧字段只占一份入口槽，不会增加它在守恒公式中出现的次数。普通减法会检查下溢，本例由 `Progress` 先排除倒退，再计算增量。

## 把试算结果交给下一个对象

[取货示例](../examples/pickup.jal)允许部分供货。顾客想买 5 件，实际只剩 3 件。票据不能按请求数量开，钱包也不该重复计算票据金额。

下面是 `Desk.buy` 的全部方法体。

```text
edit stock.pick(wanted) as picked,
     ticket.quote(before(picked).left() - picked.left(), price) as bill,
     wallet.pay(bill.due())?;
```

1. `stock.pick` 决定这次取多少。`as picked` 给这次取货后的库存命名。原来的 `stock` 仍然可读。
2. `before(picked).left() - picked.left()` 得到实际取货量。票据据此计算金额，乘法超出 32 位时以 42 拒绝。
3. `wallet.pay` 读取新票据上的金额，余额不足时以 43 拒绝。初始票据和前两步算出的新票据相互独立。
4. 任一步失败就跳过后续运算，三个原值全部保留。成功时，三个新值成为同一份 `Desk` 提案。外层的 `edit` 决定是否采用它。

```sh
./jal run examples/pickup.jal --release
```

| 操作 | 程序输出 | 已提交的库存、票据件数、余额 |
| --- | --- | --- |
| 初始状态 | 无 | 3、0、12 |
| 试算 `desk.buy(5, 4)?.units()`，再读余额 | 3、12 | 3、0、12 |
| 单价 5，应付 15，付款失败 | 43、3、0、12 | 3、0、12 |
| 单价 4，应付 12，提交成功 | 0、3、0 | 0、3、0 |

`as` 绑定的是整个方法链的成功结果。这个只读名字从下一个参与者开始可用，包括目标下标、方法参数和最后的联合检查。不能提前引用后面的结果、用别名再次写入或在 `catch` 和提交完成后访问它。只在前面给出名字时可以省略检查块。最后一个参与者要用 `as`，后面就需要检查块。

| 表达式 | 后续参与者的参数和下标 | 最后的联合检查 |
| --- | --- | --- |
| `stock`，已写 `as picked` | 原值 | 原值 |
| `picked` | 提案 | 提案 |
| `before(picked)` | 原值 | 原值 |
| 未写 `as` 的局部接收者 | 原值 | 提案 |
| 数组本身的读取 | 原值 | 原值 |

编译器直接把别名绑定到已暂存的结果上。它不会为别名重新执行取货操作或重复计算下标。若要观察一个数组元素提案，请用 `as` 给它命名。

## 在库存预订服务中使用同一条规则

[库存对象](../examples/orders/00-stock.jal)保留可用量与占用量。预订只写占用量增加多少，取消只写占用量减少多少。两者都用同一个总量反推余量。

```jalium
object Stock(free, held) {
    edit { keep free + held else fail 41; }

    available() = free;
    booked() = held;
    take(n)? -> { keep held -> held + n, free -> ?; }
    release(n)? -> { keep held -> held - n, free -> ?; }
}

main noalloc = {
    stock := Stock(5, 0);
    edit stock.take(3)?;
    edit stock.take(4) catch code => {
        print code;
        print stock.available();
        print stock.booked();
        0;
    }
    1;
}
```

第一次预订成功后余量为 2。第二次预订需要 4 份，不能得到非负余量。错误分支打印 41、2、3。服务把这项失败映射到响应码 422。[订单处理](../examples/orders/10-orders.jal)还会按请求编号识别重试。[命令行](applications.md)和 [TCP 入口](network.md)共用这套逻辑。演示服务逐一处理完整请求，`edit` 本身不会在多个进程之间同步库存。

## 把几件事当作一次操作

购买商品既要预订库存，也要扣款。每个对象只定义自己的规则。使用它们的对象决定哪几件事必须一起成功。

```jalium
object Stock(free, held) {
    left() = free;
    reserve(n)? -> {
        keep (free -> ?) + (held -> held + n) else fail 41;
    }
}

object Wallet(coins) {
    balance() = coins;
    pay(n)? -> {
        n > coins => fail 42;
        coins -> coins - n;
    }
}

object Checkout(stock:Stock, wallet:Wallet, price) {
    left() = stock.left();
    funds() = wallet.balance();

    buy(n)? -> {
        n == 0 or price > 0xffff_ffff / n => fail 40;
        edit stock.reserve(n), wallet.pay(price * n)?;
    }
}

main noalloc = {
    cart := Checkout(Stock(5, 0), Wallet(20), 6);
    print cart.buy(2)?.funds();
    print cart.funds();

    result = {
        edit cart.buy(4) catch code => code;
        0;
    };
    print result;
    print cart.left();

    edit cart.buy(2)?;
    print cart.left();
    print cart.funds();
    0;
}
```

运行 `./jal run examples/checkout.jal --release`。可以把 [checkout.jal](../examples/checkout.jal) 中的单价改成 4，观察同一组请求的不同结果。

| 步骤 | 输出 | 提交后的可用库存与余额 |
| --- | --- | --- |
| 试算购买两件，再读当前余额 | 8、20 | 5、20 |
| 购买四件，库存足够，扣款失败 | 42、5 | 5、20 |
| 购买两件，两个操作均成功 | 3、8 | 3、8 |

在 `buy` 中，`?` 作用于整组 `edit`。任一环节失败，跳过后续环节，原样向调用者返回该错误。`main` 第一次实际购买用 `catch code => code;` 结束 `result` 的求值，后面的打印和下一次购买还能执行。成功时则继续到 `0;`。同一规则适用于方法链中间的失败。

`Stock` 的 `keep` 已知总库存，用 `?` 求新余量。`buy` 在乘法之前检查了数量与价格，短路求值使数量为零时不会执行除法。检查失败时可以返回业务指定的错误码。

## 共同约束写在提交处

有些条件只在多个对象放在一起时才有意义。付款方和收款方各自都愿意接受一笔操作，还要检查二者是否对账。

```jalium
object Pocket(coins) {
    amount() = coins;
    take(n)? -> {
        n > coins => fail 41;
        coins -> coins - n;
    }
    add(n)? -> {
        n > 0xffff_ffff - coins => fail 42;
        coins -> coins + n;
    }
}

main = {
    payer := Pocket(60);
    shop := Pocket(30);
    status = {
        edit payer.take(5), shop.add(6) {
            keep payer.amount() + shop.amount() else fail 43;
            shop.amount() > 90 => fail 44;
        } catch code => code;
        0;
    };
    print status;
    print payer.amount();
    print shop.amount();
    0;
}
```

这里打印 43、60、30。把 `add(6)` 改成 `add(5)` 后打印 0、55、35。只写一遍总额公式，编译器会生成提交前和提案上的两次计算，并检查最终结果相同。

1. 从左到右计算参与者、下标和参数。后面的参与者用原来的名字读提交前的值，用前面显式声明的 `as` 名字读提案。例如 `edit a.set(b.get()), b.set(a.get());` 可以交换两个值。
2. 每个对象的链在自己的临时状态上运行。出现失败时，后面的参数和检查都不会求值。
3. 可选检查块按书写顺序执行。普通条件读取提案，条件成立就执行 `fail`。`keep` 比较同一个式子在两份状态上的结果。首个错误决定整个操作的状态码。
4. 所有检查成功才写回。错误分支里看到的仍是原值。一个带检查块的 `edit` 必须用 `?` 或 `catch` 处理可能的失败，即使其中所有方法本身都不会失败。

检查块里的 `keep` 支持参与者上无显式参数、不会失败、返回 `u32` 的观察方法，以及整数、常量、命名 `rule`、括号、加减乘和按位异或。至少要使用一次参与者的观察方法。算式中的任一加法溢出、减法下溢或乘法溢出都会拒绝本次提交。方法内部的普通算式仍须自己检查。此处没有待求的量，和[求解一个未知量的 keep](relations.md)共享有界整数计算。

## 数组中的对象也能一起提交

在[三方结算](../examples/settlement.jal)中，买家、商家和平台来自同一张账表。`as` 为新值指定一个名字，供后续参与者和检查块使用。下面摘自 `settle`。

```text
edit rows[0].pay(debit),
     rows[1].accept(credit),
     rows[2].accept(fee) as broker {
    keep sum(.balance()) else fail 43;
    broker.balance() > 10 => fail 44;
}?;
```

这里的 `sum(.balance())` 表示对这次 `edit` 中每一个参与者调用 `balance()` 并求和。编译器在原值和提案上分别计算。买家、商家、平台全部参与，其他账户不参与。增加第四个收款方时，守恒检查会自动把它计入总额。只有平台的提案还要单独查余额，因此只有它需要名字。

各参与者可以有不同类型。每个类型都必须提供同名的无参、不会失败的 `u32` 观察方法。少一个实现就是编译错误。任何一边的部分和溢出都会拒绝提交。这一写法只用于 `edit` 的 `keep`，可与普通算式和命名规则组合。它不会扫描整张表，也不会创建数组。只需要比较其中几方时，仍可以分别写出名字。

- 每个下标只执行一次。使用 `as` 后，检查块中的别名表示提案，原绑定仍表示旧值。直接修改局部变量而没有 `as` 时，块内该名字表示提案。读取数组本身仍然读取提交前的存储。
- 同一个局部变量不能在一组里写两次。连续变化写成一条链。计算出的两个下标指向同一位置时，程序会在写回前触发边界陷阱。业务上需要可恢复的错误，应像[转账](../examples/accounts.jal)一样先判断编号相同和越界。
- 可编辑的元素来自可写数组、列表或显式 `edit rows:[Wallet]` 参数。只读借用仍在使用时不能写入。借用和快照的限制见[语法手册](language.md#借用和独立副本)。

```sh
./jal run examples/settlement.jal --release
```

每次输出四行，分别为状态码和三方当前余额。

| 买家扣款 | 商家入账 | 平台收费 | 状态码 | 买家、商家、平台 |
| ---: | ---: | ---: | ---: | --- |
| 10 | 10 | 1 | 43 | 60、30、9 |
| 10 | 8 | 2 | 44 | 60、30、9 |
| 10 | 9 | 1 | 0 | 50、39、10 |

## 由使用方定义共同角色

```jalium
object Flat(fee) {
    cost(units) = fee;
}

object Meter(base, rate) {
    cost(units) = base + rate * units;
    unitPrice() = rate;
}

role Price = Flat | Meter;
list items[2]:Price;

main noalloc = {
    items[] -> Price(Flat(12));
    items[] -> Price(Meter(15, 3));
    each item in items { print item.cost(5); }
    0;
}
```

依次打印 12、30。也可以在循环外设 `total := 0;`，循环内直接写 `total -> total + item.cost(5);`。更新式允许调用对象方法和已声明的 `pure` 函数。仍会检查每个参数，禁止直接或间接输入输出。定义 `Price` 时不用修改 `Flat` 或 `Meter`。编译器取所有候选对象共有的方法。名称、显式参数类型与数量、结果类型、是否转换状态、是否可能失败都要一致。每个候选都返回自身时，角色方法返回同一个角色。`unitPrice` 只存在于 `Meter`，通过 `Price` 调用会在编译期报错。角色要求至少两个不同的具体对象，且至少存在一个可共同调用的方法。

`Price(Flat(12))` 显式选定一个实现。已知具体类型时发布版可以直调，未知时根据实际值分派。多个实现返回同一位置的字段或同一个常量时，发布版也可以省去分派。需要让同一算法分别服务具体类型时，可使用[泛型模块](language.md#泛型模块)。[报价示例](../examples/quotes.jal)演示如何修改混合列表里的不同实现。

## 封装、成本与边界

- `self` 表示当前对象，可以用 `self.left()` 调用已经声明的同级方法。方法里的裸字段名表示私有状态。外部代码可以按顺序构造新值、调用公开方法，不能直接读写字段。字段名和参数名沿用普通作用域的重名检查。
- 观察方法不能修改接收者。转换方法可以修改自己的私有字段或局部变量。方法、`edit` 的参数和检查必须遵守纯计算限制。普通辅助函数须先声明且标出 `pure`，例如 `scale(x, n) pure noalloc = x * n;`。禁止在提案中做输入输出、访问网络、登记 `defer`、使用可写切片参数或调用未声明纯计算的函数。可以在提交之后执行这些操作。
- 对象字段可包含 `u32`、`bool`、已完整定义的记录、对象或角色，按值展开。对象不能递归地按值包含自己。普通 `record` 的字段仍限于标量。构造本身按字段匹配类型，业务约束由方法、工厂函数或检查块表达。
- 每个标量占一个 32 位逻辑槽。角色占最宽实现的槽数再加一个类型编号。数组按这个宽度连续存放。参数、接收者、局部变量、暂存提案和检查临时值共用每个函数的 127 槽预算。原生调用栈的对齐会增加实际占用。没有隐式堆对象、垃圾收集器或每对象虚表。
- 单个对象是值。普通赋值保存独立状态。整个数组、列表和切片沿用只读借用。`edit` 保证的是当前执行流中这一组值的提交顺序，不提供跨线程锁、持久化事务、网络回滚或崩溃恢复。除零、下标越界等陷阱不会被 `catch` 捕获。
- [汇编器](../compiler/assembler.jal)用 `Label` 保存待回填的引用。可从[对象前端](../compiler/self/17-objects.jal)、[调用优化](../compiler/self/19-inline.jal)和[编译器对照测试](../tests/objects.mjs)追踪完整实现。
