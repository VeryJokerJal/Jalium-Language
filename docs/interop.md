# Jalium 与 C、C++、C# 互调

Jalium 可用 `extern` 调用 C 函数，用 `extern "C++"` 调用全局 C++ 函数。`export` 把一个普通的 Jalium 函数按 C ABI 导出。C 和 C++ 可以包含自动生成的头文件，C# 可以用 P/Invoke 加载同一个动态库。

## 选择构建方式

| 目标 | 命令选项 | 入口与产物 |
| --- | --- | --- |
| 直接运行调用 C/C++ 的程序 | `run --link` | 需要 `main`，按需重复传入 `--link` |
| 交付可执行程序 | `build --link` | 需要 `main`，用 `-o` 指定新文件 |
| 让宿主负责链接 | `build --object` | 生成目标文件，依赖交给宿主链接 |
| 让 C、C++、C# 加载同一份库 | `build --shared` | 至少一个 `export`，省略 `main` |

源码路径紧跟 `run` 或 `build`。构建时 `-o` 和可选的 `--header` 要指向两个不同的新文件，父目录须已存在。`--object` 不能与 `--shared` 或 `--link` 同用。

## 跑通五个调用方向

在仓库根目录运行。首次使用先执行 `./bootstrap/sdk`，更新已有 SDK 用 `./bootstrap/sdk --replace`。如果已安装发行版，可把下文的 `./jal` 改为 `jal`。互操作由原生 SDK 和目标平台的 Clang 或 GCC 完成。直接导入 C++ 函数还需要匹配的 C++ 编译器及运行库。下面的 C# 示例使用 .NET 10 SDK。

### 从 Jalium 调用 C 和 C++

[call.jal](../examples/interop/call.jal) 将三个字节借给 [sum.c](../examples/interop/sum.c)，得到 21。随后调用 [scale.cpp](../examples/interop/scale.cpp) 里的全局函数，创建一个放大器对象，返回 42。

```jal
extern c_sum(data:[u8]):u32;
extern "C++" cpp_scale(x, gain):u32;

buffer samples[3];
main = {
    samples[0] -> 5;
    samples[1] -> 7;
    samples[2] -> 9;
    print cpp_scale(c_sum(samples), 2);
    0;
}
```

```sh
src=examples/interop
./jal check "$src/call.jal"
./jal run "$src/call.jal" --link "$src/sum.c" --link "$src/scale.cpp"
```

用 `build` 可保存可执行文件。`--link` 可重复指定源文件、目标文件、静态库或平台链接器可接受的动态库。Windows DLL 通常传对应的导入库。已有的 C++ 目标文件若还需要 C++ 运行库，可显式加 `--cxx`。

```sh
out=$(mktemp -d)
cc -c "$src/sum.c" -o "$out/sum.o"
c++ -c "$src/scale.cpp" -o "$out/scale.o"
./jal build "$src/call.jal" --release --link "$out/sum.o" --link "$out/scale.o" -o "$out/call"
"$out/call"
```

### 从 C、C++ 和 C# 调用 Jalium

[exports.jal](../examples/interop/exports.jal) 导出整数相加、浮点乘法和原地修改字节数组三个函数。返回值类型和普通 Jalium 函数一样从函数体推断。`--shared` 要求至少一个导出函数并省略 `main`。带 `main` 的源码可用来生成可执行文件或目标文件。

```jal
export jal_add(left, right) = left + right;
export jal_scale(x:f64, gain:f64) = x * gain;
```

在 macOS 或 Linux 上运行以下命令。三个程序都应打印 `42`。输出文件须使用新路径。

```sh
src=examples/interop
out=$(mktemp -d)
lib="$out/libjal.so"
if [ "$(uname -s)" = Darwin ]; then lib="$out/libjal.dylib"; fi
./jal build "$src/exports.jal" --shared --release --header "$out/jal.h" -o "$lib"

cc -I"$out" "$src/from-c.c" "$lib" -o "$out/from-c"
c++ -I"$out" "$src/from-cpp.cpp" "$lib" -o "$out/from-cpp"
"$out/from-c"
"$out/from-cpp"
dotnet run --project "$src/csharp" -- "$lib"
```

- [C 示例](../examples/interop/from-c.c) 检查普通返回、溢出状态和下一次调用的恢复。
- [C++ 示例](../examples/interop/from-cpp.cpp) 将 `std::array` 的地址和元素个数交给 `jal_shift`，并检查写回的每个元素。
- [C# 示例](../examples/interop/csharp/Program.cs) 使用 `NativeLibrary.Load`、`DllImport` 和 `CallingConvention.Cdecl`。数组参数使用 `[In, Out]`，长度用 `uint` 单独传入。

如果宿主已经有自己的链接流程，可以只生成可重定位目标文件。把同一库的 Jalium 源文件作为目录或 `.jalproj` 一起传入，避免把多个带有 `jal_last_status` 的目标文件链接进同一映像。

```sh
./jal build "$src/exports.jal" --object -o "$out/jal.o"
cc -I"$out" "$src/from-c.c" "$out/jal.o" -o "$out/static-host"
"$out/static-host"
```

### Windows PowerShell

在能运行 Clang、链接 Windows SDK 和 C++ 运行库的环境中执行。先安装 [Windows SDK 的 EXE 安装器](../sdk/README.md)，重开 PowerShell。

```powershell
$src = "examples/interop"
$out = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ([guid]::NewGuid().ToString()))
jal run "$src/call.jal" --link "$src/sum.c" --link "$src/scale.cpp"
jal build "$src/exports.jal" --shared --release --header "$out/jal.h" -o "$out/jal.dll"
dotnet run --project "$src/csharp" -- "$out/jal.dll"
jal build "$src/exports.jal" --object -o "$out/jal.obj"
clang "-I$out" "$src/from-c.c" "$out/jal.obj" -o "$out/from-c.exe"
clang++ "-I$out" "$src/from-cpp.cpp" "$out/jal.obj" -o "$out/from-cpp.exe"
& "$out/from-c.exe"
& "$out/from-cpp.exe"
```

## 函数签名

`extern` 和 `export` 在文件顶层使用。先声明外部函数，再调用它。`extern "C"` 等同于 `extern`，`export "C"` 等同于 `export`。声明必须与真实实现一致。编译器检查 Jalium 一侧的参数、借用和返回类型，C 符号本身没有完整的类型信息。用 `--header` 生成声明供实现和调用方共用。

| Jalium | C ABI | C# |
| --- | --- | --- |
| 默认整数、`u32` | `uint32_t` | `uint` |
| `u8`、`u16`、`u64` | `uint8_t`、`uint16_t`、`uint64_t` | `byte`、`ushort`、`ulong` |
| `i8`、`i16`、`i32`、`i64` | `int8_t`、`int16_t`、`int32_t`、`int64_t` | `sbyte`、`short`、`int`、`long` |
| `f32`、`f64` | `float`、`double` | `float`、`double` |
| `bool` | `uint8_t`，按 0 或 1 传递 | `byte` |
| `[u8]`、`[u32]` | `const uint8_t *` 或 `const uint32_t *`，随后一个 `uint32_t` 元素个数 | `byte[]` 或 `uint[]`，随后一个 `uint` |
| `edit v:[u8]`、`edit v:[u32]` | 同上，去掉 `const` | `[In, Out]` 数组，随后一个 `uint` |

- `extern "C++"` 用 C++ 编译器解析全局函数的链接名，布尔量使用 C++ `bool`。重载需要参数类型精确匹配。命名空间函数、类方法和模板可在 C++ 侧包一层全局函数。已有 `extern "C"` 接口直接写 `extern` 即可。
- 外部函数必须标明返回类型。导入无返回值的函数可写 `extern clear(edit values:[u32]):void;`，用 `do clear(edit data);` 调用。适配层为该调用提供 Jalium 整数值 0。
- 导出函数只返回一个标量。先在函数体内处理 `?` 和 `catch`。暂不跨界传递对象、记录、裸指针、回调、可变参数、`f16` 和 128 位整数。
- 文本可以作为 `[u8]` 借出。按 UTF-8 字节长度处理，允许中间有零字节，末尾没有隐含的 C 字符串终止符。

## 数据生命周期与错误

每次进入导出函数都获得独立、清零的 Jalium 存储。函数返回即释放，包括嵌套调用。需要跨调用保存的数据可通过 `edit` 参数交还宿主。导入函数在当前调用期间借用视图，不得保存、释放或越界访问该指针。未对齐的 32 位视图会自动对齐，修改在正常返回时写回。

宿主传入的视图按长度复制进 Jalium 存储。长度为零时允许空指针。非空区间必须有效，包含可写视图的两个参数不能重叠。导出函数成功返回才会把 `edit` 内容复制回去。固定存储、列表容量、对齐填充和宿主视图合计最多 1,536 MiB。长度先按元素宽度换算成字节，超出上限时在复制之前返回状态 71。

导出调用失败时返回零，并在当前线程设置 `uint32_t jal_last_status(void)`。在下次调用前读取它，区分合法的零和失败。检查正常返回后状态为 0。以下是常见状态。

| 状态 | 含义 |
| --- | --- |
| 12 | 适配层无法分配所需内存 |
| 22 | 非空视图的指针为空，或可写区间与另一参数重叠 |
| 70 | 整数除零 |
| 71 | 越界、存储空间不足或未处理的受检整数溢出 |
| 72 | 直接导入的 C++ 函数抛出异常 |
| 73 | 输入输出失败 |

`stop n` 结束当前导出并记录 `n`。这些退出路径遵循 Jalium 的陷阱语义，跳过普通清理代码。编译成带 `main` 的程序时，错误状态成为进程退出码。外部代码仍在同一进程中运行，错误指针或原生崩溃会影响宿主。C 链接的入口必须自行捕获 C++ 异常。

## 构建边界与测试

- `--link`、`--shared`、`--object` 或 `--ffi` 启用原生互操作。单独使用 `--ffi` 可链接工具链默认提供的符号。常规 `jal run` 仍通过 Wasm 运行。互操作模式不提供浏览器、增量会话、系统服务或 TCP 后端。
- `jalc` 生成已检查的签名和位置无关的 ARM64 或 x64 机器码。主机工具通过管道把适配代码交给 C/C++ 工具链完成 ABI 转换、目标文件封装和链接。普通 Jalium 构建不需要这套工具链。互操作发布版保留全部函数，所有导入都要有定义。
- `--target` 支持 macOS、Linux、Windows 的 ARM64 和 x64。可以用 Clang 交叉生成 `--object`。链接目标程序或动态库还需要对应的 SDK、链接器和运行库。可用 `CC`、`CXX` 指定工具链的驱动程序路径。
- `node tests/interop.mjs --dotnet` 在临时目录中验证实际调用。省略 `--dotnet` 只验证 C、C++。`node tests/verify.mjs` 包含无需系统链接器的声明诊断及六个原生目标的代码生成检查。
