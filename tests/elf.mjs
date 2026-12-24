import {strict as assert} from "node:assert"
import {readFileSync} from "node:fs"
import {machine} from "./isa/host.mjs"
import {socketModel} from "./isa/sockets.mjs"

export function verifyElfBuffers({compile}) {
  const threshold=8*1024*1024
  const target="linux-x64"
  const handles=readFileSync("tests/tcp/handles.jal","utf8").replace("data[16]","data["+threshold+"]")
  const source=n=>`buffer data[${n}]; main={
    write data[0]; write data[${n-1}];
    data[0]->read; data[${n-1}]->read;
    write data[0]; write data[${n-1}]; 42;
  }`
  for(const release of [false,true]) {
    const image=(text,t=target)=>Buffer.from(compile(text,t,{release}))
    const check=(bytes,n,mapped,prefix=0)=>{
      const stack=mapped?120:176
      assert.equal(bytes.readUInt16LE(56),mapped?2:3)
      assert.equal(bytes.readUInt32LE(68),5)
      assert.equal(bytes.readUInt32LE(stack),0x6474e551)
      assert.equal(bytes.readUInt32LE(stack+4),6)
      assert.equal(bytes.readUInt32LE(96),bytes.length)
      assert.equal(bytes.readUInt32LE(104),bytes.length)
      if(mapped) {
        const start=bytes.readUInt32LE(24)-0x400000
        assert(start>=stack+56 && start<256)
        assert.equal(bytes.readUInt32LE(start+3),n)
        assert.equal(bytes.readUInt32LE(259),prefix)
      } else {
        assert.equal(bytes.readUInt32LE(24),0x400100)
        assert.equal(bytes.readUInt32LE(120),1)
        assert.equal(bytes.readUInt32LE(124),6)
        assert.equal(bytes.readUInt32LE(152),0)
        assert.equal(bytes.readUInt32LE(160),n)
      }
    }
    const small=image(source(threshold-1))
    check(small,threshold-1,false)
    check(image(source(threshold),"linux-arm64"),threshold,false)
    for(const size of [threshold-1,threshold,threshold+1,64*1024*1024]) {
      const bytes=image(source(size))
      const mapped=size>=threshold
      check(bytes,size,mapped)
      if(size===threshold)assert.equal(bytes.length,small.length)
      const run=machine(target,bytes)
      for(const input of [Buffer.of(71,83),Buffer.of(255,0)]) {
        if(mapped) {
          const failure=run(input,{fault:"mmap"})
          assert.equal(failure.status,70)
          assert.equal(failure.stdout.length+failure.stderr.length+failure.transfers,0)
        }
        const ok=run(input,{chunk:1})
        assert.equal(ok.status,42)
        assert.deepEqual(ok.stdout,Buffer.of(0,0,...input))
      }
    }
    // The address returned by mmap includes the socket table before
    // user data, plus text literals after the final writable byte.
    const bytes=image(handles)
    assert(bytes.readUInt32LE(208)>threshold+4096)
    check(bytes,bytes.readUInt32LE(208),true,4096)
    const sim=socketModel({clients:[["ABC"]],short:8})
    const reply=machine(target,bytes)(Buffer.alloc(0),{net:sim.net})
    assert.equal(reply.status,42)
    assert.deepEqual(sim.sent,[[74,97,108,66,67]])
    assert.equal(sim.active.size,0)
  }
  console.log("ok  ELF buffers, demand-zero pages, failure before I/O, text and TCP workspace")
}
