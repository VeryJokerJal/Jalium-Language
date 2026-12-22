import { strict as assert } from "node:assert"
import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { joinSources, projectPaths, standardHeader, targets } from "../web/compiler.mjs"
import { machine } from "./isa/host.mjs"

// The two legacy entry points must not acquire imports from standard.jalproj.
export async function verifyStandardOrders({compile, execute, stdlib, code, host, sessions}) {
  const orders = path => code("../orders/"+path)
  const entry = name => projectPaths(orders(name+".jalproj")).map(orders)
  const csv = entry("standard"), tcp = entry("server")
  const binary = ["00-stock.jal","10-orders.jal","90-main.jal"].map(orders)
  const request = Buffer.concat([
    Buffer.from("?\r\n+,1,7\n+,1,7\n+,1,6\n+,2,4\n-,2\n-,1\n-,1\n+,1,7\n+,2,4\n"),
    Buffer.from("+,255,10\n+,256,1\n-,255,2\n+,0,256\n+,0,4294967296\n+,0,0\n+,0,\n\n"),
    Buffer.of(0xff,10), Buffer.from("x".repeat(65)+"\n?,\n-,255\n+,0,2\n?")
  ])
  const expected = "200,10,0\n201,3,7\n201,3,7\n409,3,7\n422,3,7\n404,3,7\n"+
    "204,10,0\n204,10,0\n201,10,0\n422,10,0\n201,0,10\n"+"400,0,10\n".repeat(10)+
    "204,10,0\n201,8,2\n200,8,2\n"
  for (const release of [false,true]) {
    for (const [name,tag] of Object.entries(targets)) {
      const image=Buffer.from(compile(csv,name,{stdlib,release}))
      if (existsSync(host)) {
        const input=Buffer.concat([standardHeader(stdlib),Buffer.from((release?"R":"")+tag),joinSources(csv)])
        const result=spawnSync(host,[],{input})
        assert.equal(result.status,0,name)
        assert(result.stdout.equals(image),name+" native compiler mismatch")
      }
      if (name==="wasm32") {
        let data,pos,out
        const env={read:()=>data[pos++]??256,write:b=>out.push(b)}
        const app=new WebAssembly.Instance(new WebAssembly.Module(image),{env})
        function run(input,output) {
          data=input; pos=0; out=[]
          assert.equal(app.exports.main(),0)
          assert.equal(Buffer.from(out).toString(),output)
        }
        run(request,expected)
        run(Buffer.from("?\n+,0,3\n-,255"),"200,10,0\n201,7,3\n404,7,3\n")
        run(Buffer.from("+,3,1\n-,3\n?\n".repeat(1024)),
          "201,9,1\n204,10,0\n200,10,0\n"+"201,10,0\n204,10,0\n200,10,0\n".repeat(1023))
        // A malformed row must not claim its ID. Exercise the full byte domain
        // with exactly 64-byte rows followed by short and repeated requests.
        const rows=[], replies=[]
        for (let id=0;id<256;id++) {
          const n=1+id%10
          const key=String(id).padStart(61-String(n).length,"0")
          rows.push(`+,${id},x`,`+,${key},${n}`,`+,${id},${n+1}`,`-,${id}`,`-,${id}`)
          replies.push("400,10,0",`201,${10-n},${n}`,`409,${10-n},${n}`,"204,10,0","204,10,0")
        }
        run(Buffer.from(rows.join("\r\n")),replies.join("\n")+"\n")
        run(Buffer.alloc(0),"")
      } else if (name!=="macos-system" && name!=="check") {
        const r=machine(name,image)(request,{chunk:1})
        assert.equal(r.status,0,name)
        assert.equal(r.stdout.toString(),expected,name)
      }
    }
    const legacy=compile(binary,"wasm32",{release})
    assert.deepEqual(execute(legacy,[10,43,1,3,43,1,3,45,1,45,1]),[0,"201\n201\n204\n204\n10\n0\n"])
    assert.deepEqual(execute(legacy,[10,43,1]),[65,""])
    assert.deepEqual(execute(legacy,[10,0,1]),[65,""])
    for (const [file,bytes,answer,status] of [
      ["trim","112","112..160 12 frames\n",0],
      ["trim","4294967295","rejected 100..160 15 frames\n",0],
      ["trim","4294967296","",65],
      ["reserve",[3,6,5],"5 free, 5 held\nrejected 5 free, 5 held\n0 free, 10 held\n",0],
      ["select",[1,65,97,0,66,98,2,67,99],"A\0aC\x02c",0],
      ["substitute","你好，{{name}}👍🏽！{{name}}","你好，Jalium👍🏽！Jalium",0]
    ]) {
      const src=code("../"+file+".jal")
      assert.deepEqual(execute(compile(src,"wasm32",{release}),bytes),[status,answer])
    }
  }
  for (const create of sessions) {
    const session=await create()
    try {
      for (const src of [csv,binary,tcp,csv]) {
        const clean=compile(src,"wasm32",src===csv?{stdlib}:{})
        assert(Buffer.from((await session.compile(src)).bytes).equals(clean))
        await assert.rejects(session.compile("main=Math.max(1,2);"),/unknown name/)
        assert(Buffer.from((await session.restart()).bytes).equals(clean))
      }
      const joined=Buffer.from(joinSources(csv))
      const at=joined.indexOf("Stock(10, 0)")
      assert(at>=0)
      const updated=await session.edit(at+6,2,"11")
      joined.write("11",at+6)
      assert(Buffer.from(updated.bytes).equals(compile(joined)))
      assert.deepEqual(execute(updated.bytes,"?"),[0,"200,11,0\n"])
      const binding="use Std;"
      const start=joined.indexOf(binding)
      assert(start>=0)
      // A missing group or just a missing Convert must both roll back.
      for (const replacement of ["","use Std.IO;use Std.Math;use Std.Text;use Std.Collections;use Std.Memory;"]) {
        await assert.rejects(session.edit(start,binding.length,replacement),SyntaxError)
        assert(Buffer.from((await session.repeat()).bytes).equals(updated.bytes))
      }
      const reopened=await session.edit(start,binding.length,"use Std.*;")
      assert.deepEqual(Buffer.from(reopened.bytes),Buffer.from(updated.bytes))
      assert.deepEqual(execute(reopened.bytes,"?"),[0,"200,11,0\n"])
    } finally {await session.close()}
  }
  console.log("ok  six-module orders, three isolated entries, retries, request and instance resets, legacy CLI contracts")
}
