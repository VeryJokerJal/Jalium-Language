import {codec} from "./ui-sheet-codec.mjs"
import {spawnSync} from "node:child_process"
import {fileURLToPath} from "node:url"
import assert from "node:assert/strict"
const convert=await codec("use Std.UI.SheetWriter as W; use Std.UI.SheetReader as R;",`
buffer job[16]:u32;
buffer kinds[4]:u32;
buffer cell[1024];
buffer xml[65536];
buffer strings[65536];
buffer lookup[512]:u32;
convert(mode,n)? noalloc = {
    when mode==0 {
        kinds[0]->0;kinds[1]->1;kinds[2]->2;kinds[3]->7;
        true=>W.workbook(edit output,edit job,edit cell,source[0..n],kinds,9,true)?;
    }
    when mode>=10 {
        do R.open(edit job,edit scratch,edit xml,edit cell,source[0..n],mode-11,9)?;
        limit [prev=0,i=0] = {
            phase=R.prepare(edit job,edit scratch,edit lookup,edit xml,edit strings,source[0..n],13)?;
            progress=R.progress(job);
            progress<prev or progress>1000 or i>100000=>fail 93;
            phase==R.active=>i;
            next progress,i+1;
        };
        limit<4=>fail 94;
        R.step(edit job,edit output,edit cell,scratch,lookup,xml,strings,256)?!=R.done or R.progress(job)!=1000=>fail 95;
        true=>job[R.offset];
    }
    R.workbook(edit output,edit job,edit scratch,edit lookup,edit xml,edit strings,edit cell,source[0..n],mode-1,9)?;
}`)
const fixture=(mode,input)=>{
  const res=spawnSync(process.env.PYTHON||"python",["-X","utf8",fileURLToPath(new URL("./ui-sheet-reference.py",import.meta.url)),mode],{input})
  if(res.error)throw res.error
  assert.equal(res.status,0,res.stderr.toString())
  return res.stdout
}
const table=Buffer.from('项目\t金额\t在售\t日期\r\n=1+1\t-2.25\t1\t2024-02-29\r\n"A&<>\n中文"\t4.5\t0\t2026-12-26')
const output=convert(table,0)
fixture("verify",output)
assert.deepEqual(convert(output,1),table)
for(const epoch of ["windows","mac","shared"]){
  const book=fixture(epoch)
  const first=convert(book,1).toString()
  assert.equal(first,'项目\t金额\t时间\t起点\t截止\r\n工单 & <甲>\t-3.75\t14:30\t2024-02-29\t2026-05-02 18:15\r\n重复\t1800\t00:30\t2025-03-01\t2024-06-01 12:00\r\n\t\t\t\t\r\n\t"重\n复"\t\t\t')
  assert.equal(convert(book,2).toString(),(epoch==="shared"?"一二 & 三":"abc")+'\t重复\t\r\n123\t\t1')
  for(const sheet of [1,2])assert.deepEqual(convert(book,sheet+10),convert(book,sheet))
  assert.throws(()=>convert(book,3),/codec rejected/)
  assert.throws(()=>convert(book.subarray(0,-1),1),/codec rejected/)
}
console.log("ok  XLSX interoperability with openpyxl, two date systems, sparse multi-sheet data, rich shared strings, XML escaping and literal formula text")
