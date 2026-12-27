# Jalium 标准库 M13 · 任务与网络

在[原生互调模式](interop.md#构建边界与测试)下，网络连接由宿主负责。要直接在 Jalium 中监听端口，请使用[库存服务的构建和运行方式](network.md)。

当前[核心包](../stdlib/Std.jalpkg)共有 30 个模块，包含[字节流与显式内存管理](stdlib-streams.md)以及[多项式求根、实数与复数方程组和素数统计](numerics.md)。函数声明、包长和摘要以[索引](../stdlib/Std.index.json)为准。使用支持标准库私有列表、文件控制操作 31、动态内存操作 32–35、位计数、浮点开方、绝对值和有限性判断的配套编译器。工程级 `use Std.Net.Http;` 只引入模块短名 `Http`。可选的界面模块见[当前标准库](stdlib.md)。

下文的 M13 发行验收记录使用当时的 Std2 包，含 22 个模块、595 个公开函数声明，共 176,608 字节。

## 运行 HTTP 服务

在仓库根目录启动[示例](../examples/standard/http/main.jal)。也可解压 `Jalium-HTTP-M13.zip`，执行本平台的 `http`、`http.exe` 或 `node wasm32/run.mjs`。这些独立程序运行时无需加载标准库或编译器。

```sh
./jal run examples/standard/http --release
```

程序打印本机回环端口。在另一个终端把 12345 换成该数字。

```sh
PORT=12345
curl --http1.1 "http://127.0.0.1:$PORT/"
curl --http1.1 "http://127.0.0.1:$PORT/stop"
```

两次都应收到 `Jalium`。第二次请求使服务关闭监听套接字，继续发送已接入请求的响应。每个连接独占 4,096 字节，从接入到写完共用 2 秒。四个槽位全部占用时暂停接入。示例没有认证，停服入口仅供本机演示。

## 协作式任务

[定时、取消、互斥和通道示例](../tests/tasks.jal)可用 `./jal run tests/tasks.jal` 执行。成功退出码为 0。

- `Tasks.init` 初始化调用方提供的字数组，容量为 `(字数 - 3) / 5`。每个任务保存编号、状态、计时起点、延迟和一个 u32 载荷。只传递值或由事件循环拥有的资源编号。重新初始化前须丢弃原有编号。
- `Threading.submit` 提交工作。`Threading.dispatch` 等待最近的定时器或调用方指定的等待上限，返回一个任务编号，空闲时返回 0。调用方按 `Tasks.payload` 分派工作，每轮完成一个有界步骤。需要接收窗口事件的循环可以用 `Tasks.delayUntilNext` 限制外部等待，再用 `Tasks.poll` 轮转取出到期任务。
- `yieldWorker` 重新定时，`Tasks.park` 挂起，`Threading.signal` 唤醒。`Tasks.check` 允许在步骤边界观察取消。`cancel` 和 `complete` 中先到达的终态生效，后续操作返回 0。`result` 区分结果、尚未完成与已取消。`release` 回收终态槽，旧编号失效。`stop(edit pool,false)` 停止接收新工作，传 true 会同时取消剩余任务。
- `Sync.acquire` 用非零任务编号占有零初始化的两字锁。竞争返回 `System.retry`。只有持有者能解锁，解锁推进通知计数。`Sync.changed` 检查计数变化。`Sync.channel` 初始化固定 FIFO，容量为字数减三。满时发送返回 `System.retry`，关闭后拒绝发送，已有消息读完才报告 `System.ended`。
- 这些接口由单一事件循环驱动。没有启动 OS 工作线程或跨线程引用计数。取消不抢占正在运行的代码，已经进入的同步等待可用短轮询分解。单调时钟沿用 31 位毫秒环，单次延迟须小于 2³⁰ 毫秒。

## TCP 与 DNS

`Tcp.listen`、`port`、`accept` 和 `poll` 复用现有句柄表。单程序最多同时保有 128 个监听或连接句柄。`beginConnect` 启动非阻塞 IPv4 连接，`finishConnect` 先检查可写，再读取连接错误。等待期间会返回 `System.retry`。调用方持有句柄，失败和取消路径也要关闭。便捷接口 `connect` 负责在失败时关闭尚未交付的句柄。成功后可用 `defer Tcp.dispose(s);` 回收。

`Tasks.timeout(ms)` 创建截止时间。把同一个值传给连接、收发和重试，避免每一次短读重置预算。`readInto` 和 `writeSome` 每次只尝试一次。`readFully` 与 `writeFully` 返回 M12 的 `Stream.Progress(count,error)`，出错时保留已提交的字节数。未读到数据就遇到 EOF 为 `System.ended`，读到一部分为 `System.truncated`，超时为 `Tasks.timedOut`。写入计数表示本端接受的字节数。异步宿主在最后一次写入后等待可写，再调用 `shutdownWrite` 发送 FIN，仍可继续读对端的回复。

[客户端示例](../tests/net-client.jal)从标准输入读取两个大端端口号，由[测试程序](../tests/net.mjs)启动本地 DNS 和 HTTP 对端。`Dns.resolve` 对 localhost 和点分 IPv4 直接返回地址。其他名称由调用方指定服务器 IPv4、端口、查询编号和缓冲区。按 DNS over TCP 的长度前缀收发，校验事务编号、原始问题、指针、别名链和 A 记录所有者。可单独用 `queryInto` 生成带长度前缀的查询，`answer` 解析去掉长度前缀的应答。仅支持 ASCII 主机名和 IPv4。没有自动读取系统 DNS 配置、UDP 回退或缓存。

## HTTP 消息与背压

`requestInto` 支持 GET、POST、PUT、PATCH、DELETE。`responseInto` 输出状态码、长度、关闭连接标记和字节正文。`header` 只读消息头，`parse` 要求一条完整消息。返回的 `body` 是正文起点，`length` 是字节数。请求的 `status` 为 0。头部最多 16 KiB、100 个字段。缺少 Host、重复长度、非法换行或消息后的额外字节会失败。响应需要 Content-Length，204 和 304 可省略。暂不支持分块传输、升级、流水线、持久连接、TLS 或 HTTP/2。

`exchange` 发送一条请求，`get` 只接受 GET，在断线、截断或 I/O 失败后最多额外尝试八次。次数由调用方指定。超时及协议错误不重试。HTTP 状态码由调用方处理。

服务端给每个连接分配 `Http.slotWords` 个零初始化字和一块独占字节缓冲区。`admit` 找到空位后才接受新连接。`step` 每轮至多推进一次非阻塞传输。返回 `ready` 时处理请求，按需复用缓冲区写入响应，再用 `respond` 登记发送范围。写入期间保持缓冲区不变。返回 `done` 或发生错误后用 `drop` 释放。停服时先关监听，再逐轮推进到 `active` 为零，也可用 `abortAll` 关闭全部连接。

## 验证与分发

```sh
node tests/net.mjs
node tests/stdlib.mjs
node tests/loopback.mjs --release
python3 -IB tests/webkit.py
```

- 两个编译器在八个目标上生成开发和发布程序。六个原生目标的指令测试注入短写、暂不可写和截断，并检查句柄清理。macOS ARM64、macOS 系统脚本和 Node Wasm 实际运行本地 DNS、首次响应截断后重试、慢客户端与有序停服。
- Linux ARM64 与 x64 在本机容器内运行回环程序，并通过 Docker 内部网络双向访问 HTTP。x64 使用模拟执行。有两个本地镜像时可用 `python3 -IB tests/net-containers.py ARM64_IMAGE X64_IMAGE` 复测。未在两台物理设备、Windows 真机或 Intel Mac 上实测。
- 本机普通 WebKit 页面支持 JSPI，未提供 TCPSocket 或 TCPServerSocket。测试验证了无监听能力时返回 `System.unsupported`。具备网络能力的 Node 宿主实测了入站和出站。尚未在授权 Direct Sockets 的浏览器内验证。普通网页不会自动获得本机网络权限。
[测量汇总](stdlib-m13-summary.json)固定了原 M13 库包和应用摘要。当前源码使用整组导入，先保留本次测量，再用同一份记录生成和验证离线包。分发目录须为新目录。未传 `--measurements` 时仍检查历史记录。

```sh
python3 -IB tools/measure-stdlib.py > Std2-report.json
python3 -IB tools/release-stdlib.py Std2-dist --measurements Std2-report.json
python3 -IB tests/stdlib-release.py Std2-dist --measurements Std2-report.json
```

离线包附带完整测量记录和 SHA256SUMS。复验时核对库包与 24 份程序的摘要，解压后再从示例源码独立构建，逐一比较完整文件。
