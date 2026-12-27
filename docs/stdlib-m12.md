# Jalium 标准库 M12 · 文件与数据

向 C 函数传递编码后的数据时，使用 `[u8]` 传入字节及长度。数据可以包含零字节，不能假定末尾有字符串终止符。见[视图与类型映射](interop.md#函数签名)。

M12 发行时的 Std2 核心包有 16 个模块、528 个索引函数声明，共 148,965 字节。当时的可选 UI 包另有 3 个 UI 模块。当前[核心包](../stdlib/Std.jalpkg)的依赖、能力和公开签名见[模块索引](../stdlib/Std.index.json)。文件流、内存流和动态字节块见[字节流与动态内存](stdlib-streams.md)。

## 运行数据示例

[示例源码](../examples/standard/data/main.jal)独占新建 `海湾.jdata`，写入 4 字节大端长度和 UTF-8 JSON。程序刷新文件、回到起点、按 7 字节分块读回并校验，取出金额并以 Decimal 格式输出。它还演示闰日跨到次日。以下命令从项目根目录启动，在新建目录内运行。

```sh
root="$PWD"
work=$(mktemp -d)
(cd "$work" && "$root/jal" run "$root/examples/standard/data" --release)
```

```text
12345678901234567890.000000000001
2024-03-01T00:00:00Z
```

在同一目录再次运行，程序拒绝覆盖并返回非零退出码。可直接解压 `bin/releases/Std2-M12/Jalium-Data-M12.zip`，在空目录调用对应平台的 data、data.exe 或 `node /解压目录/wasm32/run.mjs`。无需安装 Jalium。

## 安装与兼容

在解压目录运行 `shasum -a 256 -c SHA256SUMS`。将 `Jalium-Std2-M12.zip` 中的库包放入匹配版本的工具链 `stdlib/`，使用配套的编译器和 Wasm 宿主，重开编译会话。Std2 封装格式不变。旧编译器缺少新的宿主指令，旧 Wasm 适配器也无法提供写入能力。若从源码更新，可在根目录执行以下命令。

```sh
./bootstrap/self --replace
./bootstrap/cross --replace
node tools/pack-stdlib.mjs
node tools/pack-ui.mjs
```

`--replace` 更新生成的编译器。应用编译直接输出最终程序，无需汇编器。只在维护宿主指令表时使用 `python3 -IB tools/host/encode.py`，更新后再自举。可用 `node tools/pack-stdlib.mjs --select Std.IO.Stream Std.Serialization.Json` 输出包含传递依赖的裁剪包。

## 文件、流与目录

| 目标 | 操作 | 失败与恢复 |
| --- | --- | --- |
| 只读或原位更新 | `File.open(path)` 只读，`File.update(path)` 读写已有文件 | 路径非空，UTF-8 合法，无 NUL，最多 1023 字节。句柄用 `close` 或 `defer File.dispose(f)` 释放 |
| 保留已有文件 | `File.create` 独占新建，`File.save` 再写完、刷新并关闭 | 由系统独占创建，存在时用 `Diagnostics.kind` 判断 `System.exists`。写入中断可能留下部分新文件 |
| 明确允许覆盖 | `File.replace` 打开时即截断，`File.saveReplacing` 截断后写入并关闭 | 适用于可以重建的文件。写入失败时原内容无法恢复 |
| 先写后换 | `File.saveStaged(edit scratch,staging,path,src)` | 使用同目录、调用方选定的全新暂存名。独占新建、写完、刷新、关闭均成功后才重命名。保留失败时的暂存文件，调用方可检查恢复 |
| 定位、短传输 | `File.seek(f,offset)` 从起点定位，`readInto` 和 `writeSome` 返回本次字节数，`writeAll` 循环，`flush` 请求同步 | 偏移为无符号 32 位。非空读取到末尾返回 `System.ended`，非空写入无进展返回 `System.ioError` |
| [字节流与动态内存](stdlib-streams.md) | `Stream.memory`、`Stream.fromBytes`、`Stream.open`、`Stream.fromFile` | 统一的读写、复制、缓冲、定位和长度管理。文件层另提供 `File.info`、`position`、`length`、`seek64`、`setLength` 和 `setLength64` |
| 需要保留进度 | `Stream.readFully`、`writeFully` 返回 `Progress(count,error)` | 成功时 error 为 0。部分读后遇到末尾为 `System.truncated`，可用 count 从剩余切片续读。重试前先判断错误类型 |
| 精确读和分块复制 | `Stream.readExact` 与 `Stream.copy(source,target,edit chunk)` | 前者传播未读满错误，后者需要非空缓冲区和不同文件，调用方管理两端句柄 |
| 列目录 | `Directory.open`、`readPage`、`entry`、`nameInto`、`dispose` | 页至少 4096 字节，返回 0 表示结束。每页从 0 开始，按 `item.after` 前进。传给解析器的切片限于本次有效长度。页可重用，文件名须先复制出来 |
| 路径 | `Path.fileNameStart` 沿用斜杠规则，`windowsRoot` 和 `windowsFileNameStart` 识别盘符、UNC 共享路径和两种分隔符 | 偏移按 UTF-8 字节计。路径解析仅做词法处理，不跟随符号链接 |

```jal
use Std.IO.File;
buffer names[4096];
main noalloc = {
    do File.saveStaged(edit names,"report.new","report.json","{\"count\":42}")?;
    0;
}
```

上述暂存名仅适合单写入方。多写入方应使用各自的暂存名。4096 字节可容纳两个最长路径的 UTF-16 表示及终止符。POSIX 使用 rename 或 renameat，Windows 使用 MoveFileExW 并指定替换。跨文件系统没有复制回退。只有底层系统和文件系统保证时才有原子可见性。这里没有同步父目录，也未模拟突然断电。替换后目标由暂存文件提供，原文件权限、扩展属性和硬链接关系不会自动复制。

[目录遍历示例](../tests/directory.jal)演示从平台页读取名字。枚举顺序、是否包含点目录由平台决定。Windows 使用 UTF-16 文件名，Linux 和 macOS 对非法 UTF-8 名字返回错误。读取目录不会递归或自动跟随条目。

## 二进制、编码、时间和 JSON

- `Std.Binary` 提供 16、32、64 位无符号整数的大小端读写。偏移可不对齐。写操作返回下一字节位置，越界或 16 位值超范围在写前返回 75。
- `Std.Encoding` 提供 UTF-8、UTF-16LE、UTF-16BE。使用 `decode(state,byte,format)` 逐字节解码，初始状态为 0。返回不超过 0x10FFFF 时产出标量，其余状态留待下一字节，结束时调用 `finish`。拒绝过长编码、无效代理项与截断序列。`transcode` 先校验并测长，出错保留目标缓冲区。BOM 按普通码点处理。
- `Time.fromUnix`、`toUnix`、`formatUtcInto`、`parseUtc` 使用 UTC 和公历，采用 20 字节的 `YYYY-MM-DDTHH:mm:ssZ`。无符号 32 位秒范围从 1970-01-01 到 2106-02-07 06:28:15，系统时钟沿用 M10 的错误保留区。持续时间用秒与毫秒表示，`plus` 检查进位和溢出。超时继续使用单调时钟。没有本地时区与闰秒换算。
- `Std.Serialization.Json` 使用调用方提供的 160 字节状态区，最大嵌套深度 64。先 `begin`，然后对每块调用 `feed` 或 `writeChunk`，最后 `finish`。支持在 UTF-8 标量、转义、代理项对、指数和关键字中间切块。非法块返回 65，容量或深度超限返回 75。失败块不推进解析进度，`writeChunk` 不改写失败块的目标。结束时的 `System.truncated` 可在补入缺失字节后重新检查。先前成功交给外部流的字节无法回滚。
- 对完整文档先调用 `validate`，再用独立工作区或复用已结束的状态区调用 `readToken`。以 `token.start..token.end` 取原始词法单元，字符串含双引号。用 `quoteInto` 和 `unquoteInto` 转义或解码。数字按原始切片传给 `parseBigInt` 或 `parseDecimal`，再用 `writeBigInt` 或 `writeDecimal` 输出，保留精确数值。Decimal 可正规化指数和尾零。要保留原始拼写可用 `writeChunk`。分块校验无需保留全文，提取单个跨块数字时需由调用方保留数字字节。未提供对象映射或自动合并重复键。

## 宿主契约

新增能力位 fileWrite 128、fileSeek 256、directory 512、fileFlush 1024、filePublish 2048、fileInfo 4096、fileResize 8192。模式 0 至 4 分别为只读、独占新建、显式截断、目录、更新。宿主操作 26 至 30 分别为写入、定位、刷新、目录页、重命名。操作 31 使用 16 字节小端控制块。命令 0 返回当前位置和长度，命令 1 设置长度，命令 2 绝对定位。命令号为首个 u32，输入的 64 位字节数位于偏移 8。文件仍使用 M10 的带代次句柄。错误分类新增 exists、noSpace 和 truncated，原生错误保留在 `Diagnostics.raw`。

浏览器默认没有文件能力。Wasm 的 `createSystem` 只使用显式传入的同步 files 适配器。除 open、read、close 外按需提供 write、seek、flush、entries、publish、info、setLength。info 返回含 position 和 length 的对象。entries 返回多条小端 u32 长度加 UTF-8 文件名，单次传输最多 65,536 字节。JS 传输拷贝字节，不保留客体内存视图。Node 的本地运行器使用进程权限，seek 后按显式位置读写。浏览器授权文件选择器与异步适配留给后续阶段。

## 复验

```sh
python3 -IB tools/host/encode.py --check
node tools/pack-stdlib.mjs --check
node tools/pack-ui.mjs --check
node tests/data.mjs
node tests/stream.mjs
node tests/stdlib-cli.mjs
node tests/stdlib-hosts.mjs
node tests/ui.mjs
python3 -IB tests/webkit.py
node tests/verify.mjs
python3 -IB tools/release-stdlib.py bin/releases/Std2-M12 --check
python3 -IB tests/stdlib-release.py bin/releases/Std2-M12
```

[数据测试](../tests/data.mjs)对八个目标分别比较调试和发布模式的种子编译器与自举编译器产物，六个原生目标接入指令模拟器，注入短传输和平台目录记录。macOS ARM64、macOS 系统脚本和 Node 实际操作本地临时目录。Linux ARM64 与 x64 另在容器内复测文件写入、定位、复制、目录和分阶段保存。WebKit Worker 验证默认拒绝写入，再显式授予内存文件适配器，以每次最多读 2 字节、写 3 字节运行示例。未向浏览器授予本机磁盘权限。Windows 两种架构与 Intel Mac 未在对应系统上运行。磁盘满、权限撤回、刷新失败与取消通过适配器注入。

[测量汇总](stdlib-m12-summary.json)记录包大小、编译器摘要和目标产物。数据示例发布版为 Wasm 16,327 字节、macOS ARM64 33,188 字节，未达到 10 KB。重新测量使用 `python3 -IB tools/measure-stdlib.py`，确认后更新测量文件，再用 `python3 -IB tools/release-stdlib.py 新目录` 生成分发包。
