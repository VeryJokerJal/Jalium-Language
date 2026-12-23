# Jalium 标准库 M10

M10 为 Std2 增加 `Std.System`、`Std.IO.File`、`Std.Time` 和 `Std.Diagnostics`。完整包现在有 11 个模块、467 个索引函数声明。使用这四个模块时请同步更新编译器和库包。安装时把 `stdlib/Std.jalpkg` 放到工具链根目录的同名位置并重开编译会话。[包格式与裁剪](stdlib-m9.md#包格式与离线裁剪)保持兼容。

在仓库根目录运行下面的命令。[示例](../examples/standard/system/main.jal)会读取当前目录下 `README.md` 的前八个字节，原样输出后换行。可用 `head -c 8 README.md` 核对读取内容。

```sh
./jal check examples/standard/system
./jal run examples/standard/system --release
```

```jal
use Std.System;
use Std.IO.File;
buffer header[8];

main noalloc = {
    !System.supports(System.fileRead) => 69;
    file = File.open("README.md")?;
    defer File.dispose(file);
    count = File.readInto(file,edit header[0..header.size])?;
    write from header[0..count];
    write 10;
    0;
}
```

`File.open` 接受 1 到 1023 个 UTF-8 字节，拒绝 NUL 和非法编码。相对路径以进程工作目录或宿主授权的目录为准。Windows 原生入口转换成 UTF-16，再调用 CreateFileW。浏览器宿主可把路径映射到用户明确授权的文件。宿主负责路径访问策略。

`File.readInto` 只写入返回长度对应的前缀，允许短读。空目标返回 0，非空目标遇到文件尾返回 `System.ended`。需要完整内容时由调用方循环。M10 只提供只读文件和同步传输。

## 平台能力

`System.platform()` 区分 macOS、linux、windows、browser 和 node。架构由 `System.architecture()` 返回 arm64、x64 或 wasm32。macOS 系统脚本报告 macOS 和 wasm32。用 `System.supports(mask)` 测试组合掩码中是否每项都可用。能力只说明入口可用，具体资源仍可能被拒绝。

| 能力位 | 原生 macOS、Linux | 原生 Windows | macOS 系统脚本 | Node CLI | 浏览器默认宿主 |
| --- | --- | --- | --- | --- | --- |
| fileRead · 1 | 有 | 有 | 有 | 有 | 需授权 |
| monotonic · 2、wallClock · 4 | 有 | 有 | 有 | 有 | 有 |
| timer · 8 | 有 | 有 | 有 | 有 | 需提供 |
| arguments · 16、environment · 32 | 有 | 未提供 | 未提供 | 有 | 需提供 |
| inputEvent · 64 | 有 | 有 | 有 | 未提供 | 需提供 |

`System.argumentInto(index,edit dst)` 从第一个业务参数开始，索引为 0。`./jal run FILE --release -- ARG` 或 PowerShell 的 `-ProgramArgs` 传入参数。`System.environmentInto` 按宿主顺序返回一项 `NAME=VALUE`。两者都返回字节数，不附加 NUL。索引越界为 ended，空间不足为 exhausted，不写入半条内容。POSIX 原样复制进程提供的字节。使用前先查询能力。环境变量可能包含凭据，日志应避免输出完整环境。

`System.wait(ms)` 同步等待指定毫秒数。`System.waitInput(ms)` 等待标准输入的系统事件，返回 1 表示就绪，0 表示超时。0 毫秒可用于非阻塞探测。就绪包含挂断和文件结束，实际结果由后续读取确定。Windows 控制台信号也可能来自非字符事件。两个接口均拒绝大于 2³¹−1 的超时。等待期间不调度用户回调。

## 时钟与超时

`Time.milliseconds()?` 返回单调时钟的低 31 位毫秒。`Time.elapsed(start,now)?` 按模 2³¹ 计算，接受跨一次回绕的小间隔。`Time.expired(start,now,duration)?` 在达到期限时返回真。间隔和期限必须小于 2³⁰ 毫秒，约 12.4 天。反向跳变产生的超长间隔返回 invalid。调用者应在半周期内采样，不能用这一接口恢复错过的完整周期。

`Time.unixSeconds()?` 返回 1970 年以来的 UTC 整秒，范围为 0 到 0xfffffeff。`Time.utcDay(seconds)` 返回从纪元起的天数，`Time.secondOfDay(seconds)` 返回 UTC 当日秒数。日期变化或校时不会改变单调时钟的超时判断。

## 失败与清理

`?` 传播完整的非零 u32 失败码。`catch e => ...` 中可用 `Diagnostics.kind(e)` 分支，并保留 e。`Diagnostics.raw(e)` 提取文件操作等返回的 errno、Win32 或 libuv 错误号的绝对值。对没有系统错误号的状态返回 0。错误码保存在返回值里，后续调用和清理不会覆盖它。不要把进程退出码当成完整错误信息。

| System 分类 | 处理方式 |
| --- | --- |
| unsupported、denied | 前者缺少能力，后者表示资源访问遭拒 |
| closed、ended | 前者表示句柄无效或已关闭，后者表示输入或枚举结束 |
| retry、cancelled | 前者允许稍后重试，后者结束当前操作 |
| invalid、exhausted | 检查路径、参数、目标大小或可用槽位 |
| missing、ioError | 检查资源是否存在，保留原始失败码排查系统错误 |

需要检查关闭错误时调用 `File.close(file)?`。延迟清理可写 `defer File.dispose(file);`，它会尝试关闭并返回状态字，defer 会丢弃该状态。句柄复制共享同一资源。关闭前先让槽位失效，即使系统关闭失败也不能重试原句柄。普通返回和失败传播执行 defer，语言陷阱沿用既有语义。Wasm 运行器在 finally 中回收残留文件。

## 宿主契约

- 编译器仅在包体解析期间开放固定操作号的 host 入口。JIR 110 复用三字参数和一个 u32 结果。路径按只读借用检查，读取、参数与环境输出要求 edit 借用。pure 中禁止系统操作，noalloc 约束 Jalium 侧的动态分配。
- 同一实例在所属线程同步执行。原生代码使用 64 位指针、小端序和 16 字节对齐的系统调用栈。ARM64 使用 X19，x64 使用 R15 存放语言内存基址。Win64 额外预留调用空间。每个文件槽占 16 字节，存储系统句柄加一和校验标签。标签低字节 192 至 255 表示文件及槽号，与 TCP 的 1 至 128 分离。高 23 位是代次，达到上限后停用该槽。每个实例同时最多打开 64 个文件。标签只在本实例中有效，不可持久化。
- 原生实现使用私有页和固定栈空间。操作系统可能分配内核资源。Wasm 宿主单独分配槽表、路径快照和每次最多 64 KiB 的读取快照。同步调用结束后文件适配器不持有语言内存。没有提供异步文件请求。
- [Wasm 宿主](../web/system.mjs)的 runSystem 接受模块、控制台导入和能力对象。[runConsole](../web/console.mjs) 的 system 选项接受同一能力对象。files 提供同步 open(pathBytes)、read(resource,count)、close(resource)。read 返回 Uint8Array。可提供 args、environment 两个字符串数组、毫秒时钟 ticks 和 now、wait、waitInput 以及 AbortSignal。取消在调用边界检查，同步系统调用进行中无法抢占。
- 仅用系统服务时导入 env.sys，混用 TCP 时通过 [runTcp](../web/tcp.mjs) 导入 env.mix。单独使用 TCP 仍为 env.tcp。发布模式按可达调用裁剪。Node 的本地运行器提供当前进程的文件和环境访问，浏览器默认没有这两项权限。

## 复验

```sh
node tools/pack-stdlib.mjs --check
node tests/system.mjs
node tests/stdlib.mjs
node tests/stdlib-hosts.mjs
python3 -IB tests/webkit.py
```

WebKit 测试需要 macOS。六个原生目标分别交叉构建，并在指令模拟器中检查实际调用、错误码和结果。真机覆盖 macOS ARM64、本机系统脚本、Node 与 WebKit。其他原生目标尚未在对应操作系统的真机上运行。[测量记录](stdlib-m10-measurements.json)包含工具链与库包摘要。

维护原生指令模板时，可用 `python3 tools/host/encode.py --check` 核对两套编译器内嵌的指令与脚本。这个离线检查使用 Clang 汇编模板。自举与应用构建直接使用内嵌字节，不调用外部汇编器或链接器。
