# 字节流与动态内存

用 `Std.IO.Stream` 处理文件和可扩展的内存流。用 `Std.Memory.Heap` 管理需要自行决定生命周期的字节块。两者都只在当前程序实例内有效。复制句柄会共享同一份数据，关闭或释放后所有别名一起失效。不要把这些句柄序列化。

请同时更新编译器、运行宿主与 `stdlib/Std.jalpkg`。配套编译器支持文件控制操作 31 和堆操作 32–35。原生程序重新编译后自带分配器，窗口程序还需更新宿主。Wasm 使用配套的 `web/system.mjs`。Wasm 文件适配器可通过 `System.supports(System.fileInfo)` 和 `System.supports(System.fileResize)` 分别检查位置与长度查询、截断与扩展支持。纯内存流无需文件授权。

## 从内存复制到文件

[完整示例](../examples/standard/streams/main.jal)用堆块编码长度，把长度和 UTF-8 正文写进内存流，分块复制到新文件，关闭后重新打开并校验。示例会独占创建 `example.stream`，请在可写的空目录运行。下面的程序只使用内存。

```jalium
use Std.IO.Stream;
use Std.Memory.Heap;
buffer out[16];
main={
    s=Stream.memory(0)?;
    defer Stream.dispose(s);
    do Stream.writeAll(s,"hello")?;
    do Stream.seek(s,1)?;
    do Stream.writeByte(s,'a')?;
    n=Stream.toBytes(s,edit out)?;
    write out[0..n];
    do Stream.close(s)?;
    Heap.count();
}
```

输出 `hallo`。显式 `close` 可以检查写入和关闭错误。随后执行的 `defer` 通过代次检查发现句柄已失效，不会关闭复用这个槽位的新流。

## 选择流

下表省略 `Stream.`。带路径的函数遵循 [File 的 UTF-8 路径约定](stdlib-m12.md)。流构造成功后从调用者获得所有权，除非传入 `leaveOpen=true`。

| 构造函数 | 用法 |
| --- | --- |
| `open(path)`、`update(path)` | 只读打开或读写已有文件。初始位置为零 |
| `create(path)`、`replace(path)` | 独占新建，或在打开时截断。只对允许丢弃旧内容的文件用 `replace` |
| `append(path)` | 读写打开并定位到末尾。缺失时独占创建。仍能定位，多个写入者之间没有原子追加保证 |
| `fromFile(file,readable,writable,leaveOpen)` | 包装现有 `File.Handle`。调用方只能声明实际具有的权限。在流关闭前不要通过别名移动底层游标 |
| `memory(capacity)` | 新建长度为零的内存流，写入时自动扩容 |
| `fromBytes(src,writable)` | 复制初始字节，位置为零。只读流拒绝写入、截断和改容量 |
| `nullStream()` | 写入成功并丢弃字节，读取立即到末尾，不可定位 |

`valid`、`canRead`、`canWrite`、`canSeek` 用于查询状态。每个实例最多同时使用 1,023 个流描述符，另受宿主文件句柄预算约束。流关闭后描述符可复用。

模块的私有存储会占用编译器的 32 个缓冲区和列表声明名额。单独导入 `Std.Memory.Heap` 仅占一个 32 字节控制缓冲区。`Std.IO.Stream` 连同依赖共使用 6 个名额。同一依赖只计算一次。释放块或关闭流会回收运行时资源，编译时的声明数不变。

## 读写、定位和错误

| 操作 | 约定 |
| --- | --- |
| `readInto(s,edit dst)`、`readByte(s)` | 非空切片读取返回 0 表示末尾，单字节读取在末尾返回 `System.ended`。短读正常 |
| `readAtLeast(s,edit dst,minimum)`、`readExactly(s,edit dst)` | 前者可读到切片长度，后者要求读满。立即结束为 `System.ended`，读了一部分后结束为 `System.truncated` |
| `readProgress(s,edit dst,minimum)`、`writeProgress(s,src)` | 返回 `Progress(count,error)`，即使失败也记录已经交给接收端的字节数。成功时 error 为 0 |
| `writeSome(s,src)`、`writeAll(s,src)`、`writeByte(s,value)` | 分别允许短写、要求写完和写单字节。单字节只接受 0 到 255 |
| `copyTo(src,dst,edit chunk)`、`copyExactly(src,dst,edit chunk,n)` | 从当前位置复制到末尾或恰好 n 字节。缓冲区必须非空。不要把同一个文件作为两端。`copyTo` 的返回值为 32 位，传输达到 4 GiB 时会在复制完成后报告 `System.exhausted`，不要据此重复写入 |
| `copyProgress(src,dst,edit chunk)` | 返回 `Transfer(low,high,error)`，文件可能达到 4 GiB 时优先用此函数。已复制的总字节数为 `high × 2³² + low`。目标写失败时尽可能把可定位源退回未写部分。恢复前核实游标 |
| `position(s)`、`length(s)`、`info(s)` | 前两者在结果超出 32 位时返回 `System.exhausted`。后者返回 `File.Info(position,positionHigh,length,lengthHigh)`，位置计入缓冲区中的未写和预读数据 |
| `seek(s,offset)`、`seek64(s,low,high)` | 从头定位，允许超过长度。64 位参数低字在前，高字最高位必须为零 |
| `seekFrom(s,delta,origin)` | 原点为 `begin`、`current`、`end`。delta 为 32 位补码，例如 `0-%4` 表示向前 4 字节。禁止定位到负值 |
| `setLength(s,n)`、`setLength64(s,low,high)` | 截短后将越界游标移到末尾。内存流重新扩展或跨越末尾写入时补零 |
| `capacity(s)`、`setCapacity(s,n)`、`toBytes(s,edit dst)` | 仅内存流可用。容量不得小于长度。导出完整有效内容，不移动位置，目标过小则拒绝 |
| `setBufferSize(s,n)` | 文件流默认直读直写。正值开启缓冲，0 提交待写字节或校正预读位置后立即释放缓冲块。要求宿主支持定位和查询位置，切换方向前自动校正预读位置 |
| `flush(s)`、`close(s)`、`dispose(s)` | flush 提交缓冲并请求可写文件同步。close 提交缓冲并关闭拥有的文件，提交失败时可重试，已经写出的前缀不会重写。dispose 尝试提交后无条件回收，返回首个错误码。需要持久化时先显式检查 flush |

原有的 `readFully`、`readExact`、`writeFully`、`copy` 继续接收 `File.Handle`，保留原有的 `noalloc` 行为。文件流不需要把整个文件读进内存，堆预算不限制文件总长度。Web 适配器只接受 JavaScript 可精确表示的非负安全整数。没有文件授权时仍可使用内存流和空流。原生窗口程序通过 [Std.UI.LocalFiles 和 LocalStreams](ui-library.md#分段读取和保存) 访问用户选中的文件，不暴露绝对路径。

## 显式管理堆块

`Heap.allocate(n)?` 返回 `Heap.Block(slot,generation)`。新块及扩容部分清零。可分配零长度块。用 `resize(block,n)?` 调整长度并返回新长度，或用 `reallocate(block,n)?` 取得同一个句柄。空间不足时返回 `System.exhausted` 并保留原块。分配和扩容需要允许分配的调用链。

- 用 `size`、`valid` 检查块。字节访问使用 `get/put`，小端 32 位访问使用 `get32/put32`，允许非对齐偏移。
- `readInto(block,offset,edit dst)` 与 `writeAt(block,offset,src)` 对整个区间检查边界。越界返回 `System.invalid`，不会写入前半段。`fill(block,offset,n,value)` 填充指定范围。`copyTo(src,from,dst,to,n)` 支持同一块内重叠拷贝。
- `free(block)?` 使所有别名失效。再次释放或访问返回 `System.closed`。`defer Heap.dispose(block)` 可在离开函数时回收。释放、读取和写入已有空间可用于 `noalloc` 函数。
- `usage()` 返回 `Usage(low,high,blocks)`，有效载荷字节总数为 `high × 2³² + low`，包含内存流容量和文件缓冲区。它不计句柄表、页对齐和宿主开销，也不代表物理驻留量。兼容查询 `used()` 超过 32 位时返回 `0xffffffff`，`count()` 返回活动块数。
- 每个块独立申请，多个块没有共享的固定字节额度。字节切片遵循现有的有符号返回值约定，单块和单个内存流最大容量为 2,147,483,647 字节。兼容查询 `limit()` 和 `available()` 均给出这一单次请求上界，不能据此预计可用内存。实际申请可能因宿主资源或应用配置而失败。大文件应使用文件流和 64 位位置。
- 原生程序在 Windows 上用 VirtualAlloc 和 VirtualFree 管理映射，在 Linux 和 macOS 上用 mmap 和 munmap。调整大小需要同时容纳新旧块，成功保留公共前缀，释放旧映射。最后一个块释放时也归还句柄表。代次不会回绕。`compact()` 保留作兼容调用，返回 0。独立的 [托管存储](stdlib.md#混合所有权与基础存储) 保持原有生命周期。
- Wasm 适配器为每个块分配独立的字节数组，释放时移除引用，回收时机由 JavaScript 运行时决定。宿主可显式配置 `heapBytes` 和 `heapBlocks` 做资源控制。内存流截短后再扩展时，读不到被截掉的旧数据。

## 回归

在 SDK 根目录运行 `node tests/stream.mjs` 校验读写、短传输、冲突创建、失败恢复、跨 4 GiB 定位与复制计数、堆扩缩、复用和过期句柄。[混合操作测试](../tests/stream-random.jal)对文件流、内存流和独立字节数组执行相同的 4,096 步操作，逐步核对位置与长度，定期核对全部内容。运行 `node tests/ui.mjs` 检查窗口内存增长期间的画面提交。文件与目录层测试见 `node tests/data.mjs`。
