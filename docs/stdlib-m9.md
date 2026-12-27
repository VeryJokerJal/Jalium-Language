# Jalium 标准库 M9

本文的模块数量对应 M9。查看后续模块请转到[标准库说明](stdlib.md)。接入外部目标文件或静态库时，使用[原生链接参数](interop.md)，库包裁剪只处理 Jalium 模块。

M9 使用 `Std2` 独立库包，提供七个模块、445 个索引函数声明。新编译器可以读取 M8 的 `Std1` 包。要使用新增的 `Std.IO.Path`，请同时更新编译器和库包。

## 安装与试用

解压 `Jalium-Std2-M9.zip` 后，在解压目录运行 `shasum -a 256 -c SHA256SUMS`。将 `stdlib/Std.jalpkg` 安装到匹配工具链根目录下的同名位置。命令行从工具链定位包，无需项目源码旁的索引或网络服务。已有编译会话需重新创建。

在源码根目录执行下列命令。使用独立安装时，把命令中的 `./jal` 替换为该工具链的绝对路径。

```sh
./jal check examples/standard/path.jalproj
./jal run examples/standard/path.jalproj --release
```

[工程清单](../examples/standard/path.jalproj)把[主程序](../examples/standard/path/main.jal)放在[导入文件](../examples/standard/path/imports.jal)之前。运行结果为一行 `说明.txt`。当前编译器只需写一次 `use Std.IO;`。复验旧版 M9 时，请使用下面的逐模块写法。

```jal
use Std.IO.Path;
use Std.IO.Console;
main = {
    name = Path.fileName("docs/说明.txt")?;
    do Console.writeSharedLine(name)?;
    0;
}
```

## 路径接口

| 接口 | 结果 |
| --- | --- |
| `Path.fileName(src)?` | 返回可持有的不可变文本。用局部名称接收，由作用域管理。 |
| `Path.fileNameStart(src)?` | 返回最后一个斜杠之后的 UTF-8 字节偏移。可用于原始字节切片，支持 `noalloc`。 |
| `Path.fileNameInto(edit dst,src)?` | 把末段复制进独立缓冲区并返回实际字节数，支持 `noalloc`。容量不足返回 75，保留原内容。 |

上述操作只做词法处理。路径使用 `/` 分隔，反斜杠按普通字符处理。空路径、根路径和尾随斜杠返回空文件名。单独的 `.` 和 `..` 保留原文。非法 UTF-8 或零字节返回 65。不会访问文件系统、解析符号链接或判定路径权限。

## 解析规则与兼容

- `use Std.IO.Path;` 在同一入口内只绑定 `Path`。`use Std.IO.Path as P;` 通过 `P.fileName` 调用。`use Std.IO.Path.fileName as getName;` 直接绑定函数。重复同一绑定允许，不同来源占用同一短名时需要别名。
- 项目可以继续定义 `module Std`。项目成员与标准库路径相同会报告歧义。用 `use ::Std.Math;` 选库，用项目模块别名选择本地成员。普通项目模块仍沿用原声明顺序与作用域。
- 完整模块名按段区分，层数由源码和符号容量决定。模块可以同时拥有下级模块。打包器拒绝同一路径既是可见成员又是子模块。模块内部的依赖只在该模块可见。
- 缺包时安装库包。格式不兼容时更新工具链。校验失败时重新安装完整包。正确的包中缺少模块时检查路径和裁剪清单。旧版编译器无法读取 `Std2`，回退时请配套恢复旧包。

## 包格式与离线裁剪

`Std2` 第一行为版本，第二行为正文的十进制校验值，换行用 LF。校验沿用 Std1 的逐字节乘 31 加当前字节、按 32 位回绕。它用于发现传输损坏。库包应来自可信工具链。

正文由顺序排列的模块记录组成。每条记录以 `module `、相对路径、一个空格和十进制字节数开始，紧接左花括号。字节数从左花括号算到右花括号之后的 LF。路径省略根名 `Std`。打包器识别库源码中的 `module IO.Path` 与模块开头的 `use Memory;` 等私有依赖声明。这种包内声明不会改变应用源码的模块语法。

第一次需要标准库时，编译器验证包并建立完整路径到正文范围的映射。仅解析请求模块及其传递依赖，跳过无关声明。模块加载中再次请求自身时拒绝该依赖环。发布优化继续剔除无引用代码。新版自举编译器将小包放入独立存储区，超过 1 MiB 的包使用可变长度的输入前缀。详见[输入工作区](stdlib.md)。编译后程序运行时无需库包。

[索引](../stdlib/Std.index.json)记录格式、模块正文大小、直接依赖、记录、函数与直接宿主能力。编译器不读取 JSON。离线构建可用 `--select` 输出指定模块及传递依赖的独立包。例如下面的命令输出 Path、Text 和 Memory，不包含 Console。需要运行上面的打印示例时还应选入 Console。

```sh
node tools/pack-stdlib.mjs --select Std.IO.Path > path-only.jalpkg
node tools/pack-stdlib.mjs --select Std.IO.Path Std.IO.Console > path-console.jalpkg
```

裁剪命令将二进制数据发送到标准输出。请选择新的输出路径。若工程还使用 BigInt 或 Decimal，需保留 Std.Memory。浏览器和直接调用编译器的程序可将包字节作为 `{stdlib}` 传入。会话在创建时保留不可变的包副本。切换版本、运行目标或编译方式时重新创建会话。

## 复验

应先保留旧工具链，使用新的输出目录。已有编译器与源码不符时，可在源码树内为两条自举命令添加 `--replace` 重建生成物。

```sh
node tools/pack-stdlib.mjs --check
./bootstrap/self
./bootstrap/cross
node tests/stdlib.mjs
node tests/stdlib-hosts.mjs
node tests/stdlib-cli.mjs
node tests/large-session.mjs
python3 -IB tests/webkit.py
python3 -IB tests/readonly.py
node tests/verify.mjs --deep
python3 -IB tools/measure-stdlib.py
python3 -IB tools/release-stdlib.py bin/releases/Std2-M9
python3 -IB tests/stdlib-release.py bin/releases/Std2-M9
```

[测量汇总](stdlib-m9-summary.json)保留工具链散列、各次耗时、内存与八个目标的产物大小。WebKit 和只读沙箱检查使用 macOS。测量时另有编译任务运行，耗时不宜用于推断性能变化。发布脚本会校验包与订单程序的实际内容，重新测量后应先核对结果再更新记录。

| 输入 | 开发版 Wasm 字节 | 发布版 Wasm 字节 |
| --- | ---: | ---: |
| 无导入 | 66 | 66 |
| 仅 Math | 45,294 | 83 |
| 六模块只调用 Math | 76,457 | 83 |
| 六模块订单 | 97,356 | 11,569 |
| 路径示例 | 55,254 | 3,242 |

上述前四组输入在 M8 和 M9 的八个目标、两种构建模式下生成的 64 份结果逐字节相同。路径示例的 macOS ARM64 发布程序为 16,676 字节。本次处理库包和分层导入，文件系统调用、窗口和渲染后端属于后续里程碑。

## M9 验收记录

- macOS ARM64 上完成两轮自举。使用隔离的同版编译器源码，把深度测试中的六个模拟宿主分开运行。六端各自从种子重建，完成两轮自编译并复现发布编译器。合计 69,909,704,561 条编译器构建模拟指令、48 个宿主与目标组合、2,808 次模拟应用运行和 240 次发布编译器交叉构建。
- 路径示例输出 `说明.txt`，已核对本机原生、Node Wasm 与六个模拟桌面目标。WebKit Worker 验证跨文件路径导入和字节偏移。macOS 系统脚本编译器与本机编译器输出相同的发布版 Wasm。其他桌面系统的真机与 PowerShell 运行仍未验证。
- 缺包、坏包和不兼容包分别检查诊断。两个同名末级模块用别名同时导入，交换文件顺序、切换路径、重启会话并替换包后输出与全量编译一致。使用 M8 原包和新编译器复验了相同的四组对照输入。
- macOS 只读沙箱下完成工具链复验、检查和管道运行。独立安装测试只允许构建进程写指定输出及空设备，并核对目录清单。没有取得系统级文件事件轨迹。
