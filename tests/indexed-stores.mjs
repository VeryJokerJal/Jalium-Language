// Exercise indexed stores with stack operands, pinned entry locals and
// register arguments. Inspect the complete buffer even after a bounds trap.
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

const program=(prefix=0)=>`${prefix?"buffer pad["+prefix+"];":""}
  buffer data[53];
  buffer words[11]:u32;
  f(i,v,x,y)={
    data[i] -> v;
    data[i+%1] -> 0x1234;
    data[i+%2] -> x;
    data[i+%3:le32] -> y;
    data[i+%7:le32] -> 0x89abcdef;
    words[i] -> v;
    words[i+%1] -> 0xbad5eed;
    data[49:le32] -> x;
    data[48] -> y;
    42;
  }
  main={
    i=read; value=0xace02200|read;
    ${prefix?"pad["+(prefix-1)+"]->i;write pad["+(prefix-1)+"];":""}
    f(i,value,0xa7b8c9da,0xddee33bb);
  }
`

function expected(prefix,i,v) {
  const data=Buffer.alloc(prefix+53+44)
  if(prefix)data[prefix-1]=i
  const bytes=data.subarray(prefix,prefix+53)
  const words=data.subarray(prefix+53)
  let status=42
  for(const [block,p,n,value] of [
    [bytes,i,1,v], [bytes,i+1,1,0x34], [bytes,i+2,1,0xda],
    [bytes,i+3,4,0xddee33bb], [bytes,i+7,4,0x89abcdef],
    [words,i*4,4,0xace02200+v], [words,(i+1)*4,4,0xbad5eed],
    [bytes,49,4,0xa7b8c9da], [bytes,48,1,0xbb]
  ]) {
    if(p+n>block.length) {
      status=71
      break
    }
    block.writeUIntLE(value,p,n)
  }
  return {data,status}
}

export function verifyIndexedStores({compile}) {
  let cases=0
  for(const target of ["linux-x64","windows-x64","macos-x64"])for(const release of [false,true]) {
    const image=src=>Buffer.from(compile(src,target,{release}))
    for(const prefix of [0,127,128]) {
      const bytes=image(program(prefix))
      const run=machine(target,bytes)
      const label=target+" release="+release+" prefix="+prefix
      for(const i of [0,1,9,10,11,42,43,46,47,50,51,52,53,128,255]) {
        const v=(i*93+0xff)&255
        const {data,status}=expected(prefix,i,v)
        const got=run(Buffer.of(i,v),{bufferBytes:data.length,profile:true})
        assert.equal(got.status,status,label+" i="+i)
        assert.deepEqual(got.stdout,prefix?Buffer.of(i):Buffer.alloc(0),label)
        assert.deepEqual(got.buffers,data,label+" i="+i)
        if(!prefix && target==="linux-x64" && release && i===1) {
          // No push/pop of a live subscript. The call and byte I/O
          // still need stack space. The unfused version wrote 98 bytes.
          assert(got.profile.stackStore<=42,label+" stack writes")
          assert(got.steps<=75,label+" steps")
          assert(bytes.includes(Buffer.from("41c70407efcdab89","hex")),label+" direct immediate")
          assert(bytes.includes(Buffer.from("41c7448735ed5ead0b","hex")),label+" scale four with displacement")
        }
        cases++
      }
    }
    for(const fields of ["x,y","x,y,z"]) {
      const stride=fields.split(",").length*4
      const bytes=image(`record Row(${fields});buffer data[13]:Row;
        put(i,v)={data[i].y->v;data[i].x->0xabcd1234;0;}
        main={i=read;v=read;do put(i,v);
          data[i].y!=42=>7;
          print data[i].x;0;}`)
      const run=machine(target,bytes)
      const label=target+" release="+release+" stride="+stride
      if(stride===8 && target==="linux-x64" && release)
        assert(bytes.includes(Buffer.from("418b04c7","hex")),label+" scale eight")
      for(const i of [0,1,12,13,255])for(const v of [0,42,255]) {
        const data=Buffer.alloc(13*stride)
        if(i<13) {
          data.writeUInt32LE(0xabcd1234,i*stride)
          data.writeUInt32LE(v,i*stride+4)
        }
        const got=run(Buffer.of(i,v),{bufferBytes:data.length})
        assert.equal(got.status,i>=13?71:v===42?0:7,label)
        assert.deepEqual(got.buffers,data,label)
        assert.equal(got.stdout.toString(),got.status===0?0xabcd1234+"\n":"",label)
        cases++
      }
    }
  }
  console.log("ok ",cases,"x64 indexed byte, word and row stores, checks and fault ordering")
}
