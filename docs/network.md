# TCP 与库存服务

原生互调模式没有 TCP 后端。要让 C、C++ 或 C# 服务调用库存计算，可由宿主管理连接和库存状态，按请求向[导出函数](interop.md#数据生命周期与错误)传入数据，并在成功后保存结果。

M13 的 [Std.Net.Tcp、Dns 和 Http](stdlib-m13.md) 在下面的 TCP 操作上增加主动连接、半关闭、DNS 查询和 HTTP 服务。

## 试一次预订

在项目根目录运行以下命令。首字节指定 5 份库存，后面 4 个字节选择本机 IPv4 回环地址，最后两个零让系统选端口。程序打印实际端口并等待请求。

```sh
printf '\005\177\000\000\001\000\000' | ./jal run examples/orders/server.jalproj --release
```

在第二个终端把首行的数字替换成实际端口。以下客户端将五个请求连续写到同一条连接上。

```sh
PORT=12345
node --input-type=module - "$PORT" <<'JS'
import {createConnection} from "node:net"
const client = createConnection(Number(process.argv[2]), "127.0.0.1")
client.setTimeout(3000, () => client.destroy(new Error("timeout")))
client.write(Buffer.from([43, 65, 3, 43, 65, 3, 63, 45, 65, 63]))
let pending = Buffer.alloc(0)
let count = 0
for await (const bytes of client) {
  pending = Buffer.concat([pending, bytes])
  while (pending.length >= 4) {
    console.log(pending.readUInt16BE(), pending[2], pending[3])
    pending = pending.subarray(4)
    if (++count === 5) client.end()
  }
}
JS
```

首次预订后重复同一请求，只扣一次。查询能看到 2 份空闲、3 份已预订。取消后再次查询，5 份全部空闲。用 Ctrl+C 结束服务。

```text
201 65 3
201 65 3
200 2 3
204 65 0
200 5 0
```

也可将第一条命令中的 `./jal run examples/orders/server.jalproj --release` 换成下列任一命令生成的本机文件。输出路径须尚不存在。

```sh
./jal build examples/orders/server.jalproj --release -o orders-server
./jal build examples/orders/server.jalproj --release --target macos-system -o system-orders-server
```

[工程清单](../examples/orders/server.jalproj)选用同一份[库存逻辑](../examples/orders/00-stock.jal)和[订单逻辑](../examples/orders/10-orders.jal)，把标准输入的入口换成[网络入口](../examples/orders/tcp/90-main.jal)。启动参数共 7 字节。IPv4 和 16 位端口都按高字节在前的网络顺序。输入不足退出 65，监听失败退出 69。

## 线上的字节

| 请求 | 操作 | 返回的后两字节 |
| --- | --- | --- |
| `+`、编号、数量 | 按编号预订 | 编号、请求数量 |
| `-`、编号 | 取消预订 | 编号、0 |
| `?` | 查询 | 空闲、已预订 |
| 其他单字节 | 无效操作 | 0、0 |

编号和数量各占一个字节。每个响应固定 4 字节，前两个字节是高位在前的状态码。这是二进制协议。查询返回 200，成功预订或重放成功结果返回 201，取消或重复取消为 204。非法操作或零数量为 400，取消未预订项为 404，同编号不同用量为 409，余量不足为 422。原样重试已取消的预订仍重放最初响应，库存不会再次扣除。失败的余量检查也会被记住。

[连接表](../examples/orders/tcp/00-peers.jal)容纳 64 个客户端，每条连接单独保留未收齐的请求和未发完的响应。主循环依次推进每个连接，完整请求在同一个执行流内串行处理。超过容量的新连接会被关闭。此示例没有身份认证、加密、空闲连接驱逐或磁盘持久化，应在回环地址试用。客户端断开不能撤回已经完成的预订，恢复连接后可以按同一编号重试。

## 语言接口

[单连接回显](../examples/echo.jal)给出等待读写、切片、重试和 `defer` 关闭的完整用法。

| 表达式 | 结果 |
| --- | --- |
| `tcp.listen(tcp.loopback, 0)` | 非阻塞监听句柄。回环地址值为 `0x7f00_0001` |
| `tcp.port(listener)` | 实际端口号 |
| `tcp.poll(h, tcp.readable, ms)` | 可读、可接受连接或结束时返回 1，超时为 0 |
| `tcp.poll(h, tcp.writable, ms)` | 可尝试发送时返回 1，超时为 0 |
| `tcp.accept(listener)` | 新的连接句柄 |
| `tcp.recv(h, edit block)` | 实际写入字节数。非空目标收到 0 表示对端结束发送 |
| `tcp.send(h, block[0..n])` | 实际接受的字节数。允许短写 |
| `tcp.close(h)` | 释放句柄，成功返回 0 |

端口范围为 0 至 65,535。等待时间为 0 至 2,147,483,647 毫秒，0 表示立即返回。`tcp.again` 为 `0xffff_fffe`，表示稍后再试。`tcp.error` 为 `0xffff_ffff`，表示错误。先检查这两种结果，再用返回的长度切片。收到就绪信号后仍要处理关闭和错误。空范围传输返回 0。每个程序可同时保留最多 128 个句柄，关闭后勿再使用。

接收必须显式给出可写字节范围，发送只借用字节，可以用文本或只读切片。TCP 操作必须写在需要的副作用处。对象试算、联合提交和 `pure` 函数中不能使用它们。

## 平台与验证

原生目标由[代码生成器](../compiler/self/74-tcp.jal)发出系统调用或 Winsock 导入。`macos-system` 由 macOS 的脚本环境连接系统接口。Wasm 需要宿主提供 `env.tcp`。`./jal run` 用 [Node 适配器](../tools/node-tcp.mjs)和 [Wasm 运行接口](../web/tcp.mjs)执行，要求 Node 支持 `WebAssembly.Suspending` 和 `WebAssembly.promising`。

浏览器中的 `runTcp(program, env, {signal})` 还要能构造 `TCPServerSocket` 并获得相应权限。可参照 [Chrome Direct Sockets](https://developer.chrome.com/docs/iwa/direct-sockets) 与 [WICG 草案](https://wicg.github.io/direct-sockets/)。缺少接口时运行器会报错。当前未在隔离 Web 应用中验证监听，Node 实测不能代表普通桌面或移动网页都能监听端口。

```sh
node tests/loopback.mjs
node tests/loopback.mjs --release
node tests/loopback.mjs --native
node tests/loopback.mjs --system
```

后两条分别需要在 `bin` 下构建 `echo`、`orders-server` 和带 `system-` 前缀的相应程序。所有测试都只访问本机回环地址。模拟与真机覆盖见[验证记录](validation.md)。
