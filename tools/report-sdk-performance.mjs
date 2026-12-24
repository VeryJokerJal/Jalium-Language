// Report measured installed-SDK runs, retaining the unrounded samples in JSONL.
import {readFileSync,writeFileSync} from "node:fs"
import {join} from "node:path"
import assert from "node:assert/strict"
const folder=process.argv[2]
const lines=["# 10 万行、1,000 模块编译对照","",
  (process.argv[3]==="--reverse"?"同一台主机先运行候选版，再运行基线。":"同一台主机先运行基线，再运行候选版。")+"每类操作预热两次，随后测量 31 次。耗时为毫秒，每格为中位数 / P95。RSS 为额外启动一次进程的峰值，单位 MiB，分别列出编译器和命令行。复用为增量测试中最小复用函数数 / 总数。","",
  "完整编译从已准备好的字节输入开始，含启动 jalc。命令行从文件系统扫描项目到落盘。编辑在常驻编译器上执行并获取完整输出。还原列单独测量相同的、已锁定的 Plot 示例，离线使用本地依赖。文件系统缓存未清空。",""]
for(const kind of ["body","types"]) {
  let base
  lines.push(kind==="body"?"## 单文件函数体修改":"## 共享记录字段顺序变化","")
  for(const who of ["baseline","candidate"]) {
    const [meta,...rows]=readFileSync(join(folder,who+"-"+kind+".jsonl"),"utf8").trim().split("\n").map(JSON.parse)
    if(!base) {
      base=meta
      lines.push(meta.host.join(" · ")+"，目标 wasm32，开发模式，产物 "+meta.imageBytes+" 字节。","",
        "| SDK | 文件 | 完整编译 | CLI | 编辑 | 改变长度 | 离线还原 | RSS 编译 / CLI | 复用 |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---:|")
    }
    for(const key of ["source","image","imageBytes","expected","target","compiler","host","node","release"])assert.deepEqual(meta[key],base[key])
    assert.equal(meta.runs,31)
    assert.equal(meta.warmups,2)
    assert.deepEqual(rows.map(row=>row.files),[1,10,100,1000])
    for(const row of rows) {
      const ms=k=>{
        const item=row[k]
        if(k==="resize" && kind==="types")return "不适用"
        assert.equal(item.ms.length,meta.runs)
        return item.median.toFixed(3)+" / "+item.p95.toFixed(3)
      }
      const rss=[row.peakCompilerBytes,row.peakCliBytes].map(b=>{assert.ok(b>0);return (b/1048576).toFixed(2)}).join(" / ")
      lines.push("| "+[meta.sdk.split(" ").at(-1),row.files,...["compiler","cli","edit","resize","restore"].map(ms),rss,row.minReused+" / "+row.functions].join(" | ")+" |")
    }
  }
  lines.push("")
}
writeFileSync(join(folder,"README.md"),lines.join("\n")+"\n")
