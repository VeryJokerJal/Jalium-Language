// Exercise the real window mailbox and byte transport. No access to
// process files or the operating system clipboard is needed for this test.
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {openCompiler} from "../web/compiler.mjs"
import {createRenderer,sceneMemory} from "../ui/web/runtime.mjs"
import {createTransfers} from "../ui/web/transfers.mjs"

const read=p=>readFileSync(new URL("../"+p,import.meta.url))
const compile=await openCompiler(read("bin/jalc.wasm"))
const scene=`use Std.UI.View as UI;
use Std.UI.GridTransfer as X;
use Std.UI.Layout as L;
use Std.UI.Window as W;
buffer result[3]:u32;
buffer bytes[12288];
update(e:W.Event)? noalloc = {
    when X.reading(e) {
        used={X.offset(e)==0=>0;result[0];};
        n=X.receive(edit bytes,e,used) catch err=>0xffffffff;
        result[0]->n;
        when X.last(e) {result[1]->X.format(e);}
    }
    when X.writing(e) and result[0]<=bytes.size {
        n=X.send(e,bytes[0..result[0]]) catch err=>0;
        result[2]->n;
    }
    0;
}
main noalloc [step=0] = {
    e=UI.receive()?;
    UI.closed(e)=>0;
    e.kind==0=>1;
    do update(e)?;
    s=UI.canvas(e,result[0],0xffffff)?;
    do UI.fileButton(1,L.Box(10,10,100,40),14,s.text,"打开",X.any,false)?;
    do UI.fileButton(2,L.Box(10,60,100,40),14,s.text,"保存",X.xlsx,true)?;
    do UI.present()?;
    next step+1;
}`
const stdlib=read("stdlib/Std.UI.jalpkg")
for(const release of [false,true]){
  const app=compile(scene,"wasm32",{stdlib,release})
  const render=createRenderer(app,read("ui/web/software.wasm"),new ArrayBuffer(264192))
  const run=(kind,x=0,y=0,text="")=>render({width:288,height:316,kind,x,y,text,flags:8192})
  const first=run(1)
  assert.equal(first.controls.length,2)
  assert.equal(first.controls[0].role,14)
  assert.equal(first.controls[1].flags,136)
  const receive=(bytes,offset,last)=>run(20,(last?0xc0040001:0x80040001),offset,bytes)
  for(const n of [0,1,4095,4096,4097,8192,12288]){
    const source=Uint8Array.from({length:n},(_,i)=>i*131)
    for(let p=0;p<n||!p;p+=4096){
      const frame=receive(source.subarray(p,p+4096),p,p+4096>=n)
      assert.ok(frame.block)
      assert.equal(frame.state,Math.min(n,p+4096))
    }
    for(let p=0;p<n||!p;p+=4096){
      const block=run(21,0x80040002,p).block
      assert.deepEqual(block.bytes,source.subarray(p,p+4096))
      assert.equal(block.last,p+4096>=n)
    }
    assert.equal(run(21,0x80040002,40960).block,undefined)
    assert.equal(run(21,2,0).block,undefined)
  }
  assert.equal(receive(new Uint8Array(1),12288,true).block,undefined)
  assert.equal(receive(new Uint8Array(1),0,false).block,undefined)
  assert.equal(receive(new Uint8Array(1),4096,true).block,undefined)
  assert.throws(()=>run(20,1,0,"a\0b"),RangeError)
  assert.throws(()=>receive(new Uint8Array(4097),0,true),RangeError)
  let text="a".repeat(4095)+"汉字🎂"+"b".repeat(4093),written="",result=0
  const io=createTransfers((...args)=>run(...args).block,(id,status)=>{result=status})
  const event=type=>({type,isTrusted:true,preventDefault(){},target:{closest:()=>({dataset:{sheet:3}})},
    clipboardData:{types:["text/plain"],getData:()=>text,setData:(_,s)=>{written=s}}})
  io.clipboard(event("paste"))
  io.clipboard(event("cut"))
  assert.equal(result,0)
  assert.equal(text,written)
  text="bad\0"
  io.clipboard(event("paste"))
  assert.equal(result,65)
  io.clipboard({...event("paste"),isTrusted:false})
  assert.equal(result,65)
  run(4)
}
console.log("ok  spreadsheet binary grants, unaligned tails, split UTF-8, limits, stale offsets and clipboard")

// A local folder import, a sheet block and an editor commit may be in
// flight in one window. Exercise the same ABI as the Windows host, without
// granting a path or touching the real file system.
const mixed=`use Std.UI.Window as W;
use Std.UI.LocalFiles as Files;
use Std.UI.GridTransfer as Sheet;
use Std.UI.Drawing as D;
buffer stage[1]:u32;
buffer localData[262147];
buffer field[4096];
buffer frame[128];
update(e:W.Event)? noalloc = {
    e.kind==W.localChanged=>Files.changes(e.x,18)?;
    e.kind==W.action and e.x==10=>Files.watch(2,17)?;
    e.kind==W.action and e.x==11=>Files.unwatch(2,19)?;
    when e.kind==W.localResult {
        r=Files.result(e)?;
        when r.op==Files.watchChanges {
            done=Files.receive(edit localData,r,0)?;
            payload=localData[0..done];
            set=Files.changeSet(payload)?;
            set.count!=2 or set.flags!=Files.structureChanged=>fail 65;
            move=Files.fileChange(payload,set.first)?;
            editItem=Files.fileChange(payload,move.nextOffset)?;
            move.version!=52 or move.status!=Files.ok or payload[move.path..move.nextOffset]!="新.txt" or
                editItem.version!=91 or editItem.status!=Files.conflict or editItem.nextOffset!=done=>fail 65;
            true=>done;
        }
        when r.op==Files.readBatch {
            used=Files.receive(edit localData,r,0)?;
            batch=localData[0..used];
            first=Files.document(batch,4)?;
            next=Files.document(batch,first.nextOffset)?;
            first.tag!=88 or first.version!=25 or first.status!=0 or batch[first.start..first.nextOffset]!="目录!"=>fail 65;
            next.tag!=89 or next.status!=Files.missing or next.nextOffset!=used=>fail 65;
            true=>used;
        }
        previous=stage[0];
        n=Files.receive(edit localData,r,previous)?;
        stage[0]->n;
        true=>n;
    }
    Sheet.reading(e)=>Sheet.receive(edit field,e,0)?;
    Sheet.writing(e)=>Sheet.send(e,field)?;
    e.kind==W.changed=>W.readText(e,edit field)?;
    e.kind==W.action and e.x==1=>Files.requestRead(2,"清单.csv",7)?;
    e.kind==W.action and e.x==2=>Files.requestWrite(2,41,"清单.csv",localData,e.y,8)?;
    when e.kind==W.action and e.x==3 {
        a=Files.addRead(edit field,0,88,"清单.csv")?;
        b=Files.addRead(edit field,a,89,"表格/缺失.tsv")?;
        true=>Files.requestBatch(2,field[0..b],e.y,9)?;
    }
    e.kind==W.action and e.x==4=>Files.addRead(edit field,0,90,"../file")?;
    e.x==90=>Files.pick(Files.file,2,91,"",16384)?;
    e.kind==W.action and e.x==91=>Files.pick(Files.saveAs,2,92,"新表.csv",e.y)?;
    e.kind==W.action and e.x==92=>Files.pick(Files.file,2,93,"新表.csv",e.y)?;
    e.kind==W.action and e.x==93=>Files.requestReadWithin(2,"清单.csv",94,e.y)?;
    end=field.size-8;
    e.kind==W.action and e.x==5=>Files.addRead(edit field,end,90,"x")?;
    0;
}
main noalloc = {
    e=W.receive()?;
    e.kind==0 or e.kind==W.closing=>0;
    n=update(e) catch err=>0x80000000|err;
    do D.beginFrame(edit frame,n,0xffffffff)?;
    do W.present(frame)?;
    0;
}`
for(const release of [false,true]){
  const wasm=sceneMemory(compile(mixed,"wasm32",{stdlib,release}))
  const {memory,main}=new WebAssembly.Instance(new WebAssembly.Module(wasm),{env:{sys:()=>assert.fail()}}).exports
  const events=new Uint32Array(memory.buffer,1048576,16)
  const field=new Uint8Array(memory.buffer,1048576+64,4096)
  const local=347245*4,block=262144,request=0x400000
  const meta=new Uint32Array(memory.buffer,local,16)
  const path=new Uint8Array(memory.buffer,local+64,4096)
  const data=new Uint8Array(memory.buffer,local+4160,block)
  const name=Buffer.from("清单.csv")
  const bytes=Buffer.concat([Buffer.alloc(block-1,97),Buffer.from("风.")])
  const dispatch=(kind,x=0,y=0,text=[])=>{
    events.set([kind,480,640,x,y,1250,8192,text.length,0,0])
    field.set(text)
    assert.equal(main(),0)
    assert.equal(events[0],0)
    assert.equal(events[9],16)
    return events[8]
  }
  assert.equal(dispatch(6,1),0x80000041)
  events[11]=0x10000000
  assert.equal(dispatch(6,1),0)
  assert.equal(events[11]&request,request)
  assert.deepEqual([...meta.slice(0,8)],[5,2,0,7,0,0,name.length,0])
  assert.deepEqual(Buffer.from(path.slice(0,name.length)),name)
  const receive=(pos,n)=>{
    meta.set([5,2,41,7,pos,bytes.length,0,n,0])
    data.set(bytes.subarray(pos,pos+n))
    return dispatch(24,5,0)
  }
  assert.equal(receive(1,4),0x80000041)
  assert.equal(events[11]&request,0)
  assert.equal(receive(0,block),block)
  assert.equal(events[11]&request,request)
  assert.deepEqual([...meta.slice(0,6)],[12,2,41,7,block,bytes.length])
  const ime=Buffer.from("补货 12")
  assert.equal(dispatch(7,6,0,ime),ime.length)
  assert.equal(events[11]&request,0)
  assert(field.every(b=>!b))
  const cells=Uint8Array.from({length:4096},(_,i)=>i%255)
  assert.equal(dispatch(20,0xc0040001,0,cells),4096)
  assert.equal(events[11]&8,8)
  assert.equal(receive(block,3),bytes.length)
  for(const offset of [0,block]){
    assert.equal(dispatch(6,2,offset),0)
    const n=Math.min(block,bytes.length-offset)
    assert.deepEqual([...meta.slice(0,8)],[6,2,41,8,offset,bytes.length,name.length,n])
    assert.deepEqual(Buffer.from(data.slice(0,n)),bytes.subarray(offset,offset+n))
    assert.equal(dispatch(21,0x80040002),4096)
    assert.deepEqual(field,cells)
    assert.equal(events[11]&request,0)
  }
  for(const kind of [1,8,9,11,13,14,15,16,17]){
    assert.equal(dispatch(kind,90),0x80000002)
    assert.equal(events[11]&request,0)
  }
  for(const kind of [2,6,10,12]){
    assert.equal(dispatch(kind,90),0)
    assert.equal(events[11]&request,request)
    assert.deepEqual([...meta.slice(0,8)],[2,2,0,91,0,16384,0,0])
  }
  assert.equal(dispatch(6,91,0),0x80000041)
  assert.equal(dispatch(6,92,1024),0x80000041)
  assert.equal(dispatch(6,91,1024),0)
  const suggested=Buffer.from("新表.csv")
  assert.deepEqual([...meta.slice(0,8)],[3,2,0,92,0,1024,suggested.length,0])
  assert.deepEqual(Buffer.from(path.slice(0,suggested.length)),suggested)
  assert.equal(dispatch(6,93,0),0x80000041)
  assert.equal(dispatch(6,93,12),0)
  assert.deepEqual([...meta.slice(0,8)],[5,2,0,94,0,12,name.length,0])
  assert.equal(dispatch(6,3,19),0x80000041)
  assert.equal(dispatch(6,4),0x80000041)
  assert.equal(dispatch(6,5),0x8000004b)
  assert.equal(events[11]&request,0)
  const words=(...list)=>{
    const b=Buffer.alloc(list.length*4)
    list.forEach((n,i)=>b.writeUInt32LE(n,i*4))
    return b
  }
  const absent=Buffer.from("表格/缺失.tsv")
  const packed=Buffer.concat([words(88,name.length),name,words(89,absent.length),absent])
  assert.equal(dispatch(6,3,2048),0)
  assert.deepEqual([...meta.slice(0,8)],[15,2,0,9,0,2048,0,packed.length])
  assert.deepEqual(Buffer.from(data.slice(0,packed.length)),packed)
  // The second record starts at an unaligned address. A failed item
  // carries neither a partial document nor a version usable for writes.
  const valid=Buffer.concat([Buffer.from("JLB1"),words(88,0,25,7),Buffer.from("目录!"),words(89,4,0,0)])
  const respond=payload=>{
    meta.set([15,2,0,9,0,payload.length,0,payload.length,0])
    data.set(payload)
    return dispatch(24,15)
  }
  assert.equal(respond(valid),valid.length)
  for(const length of [0,3,19,20,26,27,valid.length-1])assert.equal(respond(valid.subarray(0,length)),0x80000041)
  for(const [at,value] of [[0,0],[12,0],[16,0xffffffff],[35,99],[39,1]]){
    const invalid=Buffer.from(valid)
    invalid.writeUInt32LE(value,at)
    assert.equal(respond(invalid),0x80000041)
  }
  assert.equal(respond(valid),valid.length)
  assert.equal(dispatch(6,10),0x80000002)
  events[11]=0x30000000
  assert.equal(dispatch(6,10),0)
  assert.deepEqual([...meta.slice(0,8)],[17,2,0,17,0,0,0,0])
  assert.equal(dispatch(25,2),0)
  assert.deepEqual([...meta.slice(0,8)],[18,2,0,18,0,0,0,0])
  const changes=Buffer.concat([Buffer.from("JLC1"),words(1,2,52,0,7),Buffer.from("新.txt"),words(91,3,0)])
  const sendChanges=payload=>{
    meta.set([18,2,0,18,0,payload.length,0,payload.length,0])
    data.set(payload)
    return dispatch(24,18)
  }
  assert.equal(sendChanges(changes),changes.length)
  for(const n of [0,3,12,23,31,changes.length-1])assert.equal(sendChanges(changes.subarray(0,n)),0x80000041)
  for(const [at,value] of [[0,0],[4,8],[8,0xffffffff],[12,0],[20,0xffffffff],[31,0],[35,6]]){
    const broken=Buffer.from(changes)
    broken.writeUInt32LE(value,at)
    assert.equal(sendChanges(broken),0x80000041)
  }
  const escape=Buffer.from(changes)
  escape.write("../file",24)
  assert.equal(sendChanges(escape),0x80000041)
  assert.equal(sendChanges(Buffer.concat([changes,Buffer.alloc(1)])),0x80000041)
  assert.equal(dispatch(6,11),0)
  assert.deepEqual([...meta.slice(0,8)],[19,2,0,19,0,0,0,0])
}
console.log("ok  coalesced folder notifications, scope checks, version records, path and frame validation")
console.log("ok  picker activation, suggested save name and bounded reads")
console.log("ok  batch paths, limits, unaligned UTF-8, rejected versions and incomplete record recovery")
console.log("ok  local file chunks, sheet grants and IME commits stay independent across a 256 KiB UTF-8 split")
