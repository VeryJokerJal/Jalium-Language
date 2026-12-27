// Compare the byte editor with grapheme boundaries and a snapshot history.
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {openCompiler} from "../web/compiler.mjs"
import {sceneMemory} from "../ui/web/runtime.mjs"
const read=name=>readFileSync(new URL("../"+name,import.meta.url))
const cc=await openCompiler(read("bin/jalc.wasm"))
const lib=read("stdlib/Std.UI.jalpkg")
const segmenter=new Intl.Segmenter("zh",{granularity:"grapheme"})
function edges(b){
  const starts=[0]
  let pos=0
  for(const {segment} of segmenter.segment(b.toString())){
    pos+=Buffer.byteLength(segment)
    starts.push(pos)
  }
  return starts
}
const initial="起始\r\nA\u030a汉字🧑🏾‍💻家👨‍👩‍👧‍👦🇨🇳🇫🇷🇯🇵\r\nx\u0308🛠️क्‍ष끝"
const image=`use Std.UI.Editors as E;
use Std.UI.Motion as M;
buffer text[1024];
buffer insert[1024];
buffer journal[256];
buffer state[2]:u32;
update(op)? noalloc = {
    used=state[0];
    bytes=M._get(3);
    each i<bytes {v=M._get(10+i);insert[i]->v;}
    when op==0 {
        cap=M._get(4);
        do E.beginBytes(edit journal[0..cap],insert[0..bytes])?;
        each i<bytes {v=insert[i];text[i]->v;}
        state[0]->bytes;state[1]->cap;
        true=>0;
    }
    space=state[1];a=M._get(1);c=M._get(2);
    when op==4 {
        x=E.alignByte(text[0..used],a)?;
        y=E.previousByte(text[0..used],a)?;
        do M._set(1,x);
        do M._set(2,y);
        true=>0;
    }
    r={op==1=>E.replaceBytes(edit journal[0..space],edit text,E.Bytes(used,a,c),insert[0..bytes])?;
       E.restoreBytes(edit journal[0..space],edit text,op==2)?;};
    state[0]->r.size;
    do M._set(1,r.anchor);
    do M._set(2,r.caret);
    do M._set(4,r.first);
    do M._set(5,r.removed);
    do M._set(6,r.inserted);
    0;
}
main noalloc = {
    result=update(M._get(0)) catch err=>err;
    size=state[0];space=state[1];
    do M._set(0,size);
    back={E.canRestoreBytes(journal[0..space],true)=>1;0;};
    ahead={E.canRestoreBytes(journal[0..space],false)=>1;0;};
    do M._set(7,back);
    do M._set(8,ahead);
    each i<size {do M._set(10+i,text[i]);}
    result;
}`
for(const release of [false,true]){
  const wasm=cc(image,"wasm32",{stdlib:lib,release})
  const {main,memory}=new WebAssembly.Instance(new WebAssembly.Module(sceneMemory(wasm)),{env:{sys:()=>assert.fail()}}).exports
  // This is the fixed motion mailbox used by tests/ui-grid-pattern.mjs.
  const io=new Uint32Array(memory.buffer,1048576+4160+262144,1040)
  const call=(op,a=0,c=0,value="",cap=256)=>{
    const bytes=Buffer.from(value)
    io.set([op,a,c,bytes.length,cap])
    io.set(bytes,10)
    return main()
  }
  const actual=()=>Buffer.from(io.subarray(10,10+io[0]))
  assert.equal(call(0,0,0,initial),0)
  const first=Buffer.from(initial),bounds=edges(first)
  for(let i=0;i<=first.length;i++){
    assert.equal(call(4,i),0)
    assert.equal(io[1],bounds.find(x=>x>=i),"right boundary "+i)
    assert.equal(io[2],bounds.findLast(x=>x<i)??0,"left boundary "+i)
  }
  const invalid=-8,exhausted=-9 // Std.System
  assert.equal(call(4,first.length+1),invalid)
  assert.equal(call(0,0,0,"",47),exhausted)
  assert.equal(call(0,0,0,Buffer.from([0x80])),invalid)
  assert.equal(call(1,0,0,Buffer.from([0xc0,0x80])),invalid)
  assert.deepEqual(actual(),first)
  const tokens=["x","y","中文","👩🏽‍🎨","\u0308","🇦","🇧","🇯🇵","\r","\n","\r\n","\u200d","1️⃣","✏️","\u0937","\u094d","\u0915","","","A","ᄀ","ᅡ","ᆨ"]
  let seed=417
  const rand=n=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)%n)
  let buf=first,back=[],ahead=[],evictions=0,failed=0,moves=0
  // A 256-byte journal uses a 16-byte header and two payloads per
  // 32-byte record. Compare the API's delta storage with full snapshots.
  const sum=()=>back.reduce((s,x)=>s+x.span,0)
  for(let run=0;run<4096;run++){
    const op=rand(10)
    if(op<3&&back.length){
      const r=back.pop()
      assert.equal(call(2),0)
      assert.deepEqual([io[1],io[2]],[r.a,r.c])
      buf=r.before
      ahead.push(r)
      moves++
    }else if(op<5&&ahead.length){
      const r=ahead.pop()
      assert.equal(call(3),0)
      assert.deepEqual([io[1],io[2]],[r.next,r.next])
      buf=r.after
      back.push(r)
      moves++
    }else{
      const a0=rand(buf.length+1),c0=run%7===0?rand(buf.length+1):a0
      const boundaries=edges(buf)
      const a=boundaries.find(i=>i>=a0),c=boundaries.find(i=>i>=c0)
      const lo=Math.min(a,c),hi=Math.max(a,c)
      const insert=run%101===0?Buffer.alloc(226,97):Buffer.from(tokens[rand(tokens.length)])
      const span=32+hi-lo+insert.length
      const status=call(1,a0,c0,insert)
      const noop=buf.subarray(lo,hi).equals(insert)
      if(span>240&&!noop){
        assert.equal(status,exhausted)
        failed++
      }else{
        assert.equal(status,0,"replace failed at "+run)
        const after=Buffer.concat([buf.subarray(0,lo),insert,buf.subarray(hi)])
        const next=edges(after).find(i=>i>=lo+insert.length)
        assert.deepEqual([...io.slice(1,3)],[next,next],"caret at "+run)
        assert.deepEqual([...io.slice(4,7)],[lo,noop?0:hi-lo,noop?0:insert.length])
        if(!noop){
          ahead.length=0
          while(sum()+span>240){back.shift();evictions++}
          back.push({a,c,span,next,before:buf,after})
        }
        buf=after
      }
    }
    assert.deepEqual(actual(),buf,"content at "+run)
    assert.deepEqual([io[7],io[8]],[+!!back.length,+!!ahead.length],"history at "+run)
  }
  assert.ok(evictions&&failed&&moves>400)
  console.log("ok ",release?"release":"debug",first.length+1,"UTF-8 boundaries, 4096 actions,",moves,"undo/redo,",evictions,"evictions,",failed,"atomic rejections")
}
