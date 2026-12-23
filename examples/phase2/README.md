# Jalium M17 离线示例

以下路径以解压后的[离线应用包](../../docs/stdlib-m17.md)为起点。在源码仓库中可按[四个程序的运行说明](../../docs/applications.md)操作。要从现有宿主调用 Jalium 函数，请参阅[动态库示例](../../docs/interop.md)。

直接打开 web/release-self.html 或 web/release-system.html。两版各有独立浏览器存储。文档和时间线保存到本机后可用“重新打开”读回。未保存的工作在刷新后丢失。文件来源的浏览器存储可被浏览器禁用，请以保存反馈为准。数据帧页只读取选择的本地文件，最大 64 KiB。库存需 TCP 宿主。

`individual/` 下另有每个程序的独立交付 ZIP。解压单独的 Wasm ZIP 后运行 `node run.mjs 程序名.wasm`。下列命令在完整示例包的解压目录运行。将 release 改为 debug 切换构建，将 macos-arm64 改为相应平台目录，Windows 文件另有 .exe 后缀。Node 版需要支持 JSPI 的环境，本轮用 Node 26.11.1 验证。

```sh
shasum -a 256 -c SHA256SUMS
release/macos-arm64/documents < documents0.in | cmp - documents0.out
release/macos-arm64/timeline < timeline0.in | cmp - timeline0.out
node host/run.mjs release/wasm32/frames.wasm < frames0.in | cmp - frames0.out
printf '\001\177\000\000\001\000\000' | node host/run.mjs release/wasm32/orders.wasm
```

最后一条只在 127.0.0.1 监听，首行是临时端口。换成 release/macos-arm64/orders 可原生运行。启动头为库存一个字节、IPv4 四个字节和大端端口两个字节。请求 ? 查询，+ 后跟编号和数量各一个字节，- 后跟编号。回复为大端两字节状态码与两个结果字节。用 Ctrl+C 结束，账本只存于进程内。请只用回环地址测试，本示例没有鉴权或 TLS。

每个应用有一份冻结的 .jal，订单由清单顺序合并。多文档和时间线程序本身使用命令流，输入输出对可直接对照，页面提供交互。二进制格式为 A5、长度 0–240、序号、载荷、长度与序号及载荷之和的低字节。短读会续读，最终 EOF 后扫描残余并统计跳过字节。
