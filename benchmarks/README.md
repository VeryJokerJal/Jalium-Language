# Jalium 运行与编译对照

## 按工作负载选择测试

| 要测量的内容 | 入口 | 如何读结果 |
| --- | --- | --- |
| 十万行和百万行的全量构建 | [生成器](native_scale.py) | [编译时间、内存和产物大小](../docs/native-scale.md)按工程规模分组 |
| 动态请求与响应 | [常驻进程](wire/resident.py) · [测试矩阵](wire/matrix.py) | [同任务对照](../docs/cpp.md)区分单条往返和批量计算 |
| 标准库导入 | [导入测试](imports.py) | 先核对[库包与模块](../docs/stdlib.md)，再比较编译成本 |
| benchLANG | [运行器](benchlang/run.py) · [输出检查](benchlang/check.py) | 对齐输入和输出后再比较各实现耗时 |

这些工作负载不能直接给出跨语言调用耗时。测量原生互调前，先按[互调指南](../docs/interop.md)验证返回值和写回结果。分别记录进程启动、加载动态库、首次调用和重复调用的成本。
