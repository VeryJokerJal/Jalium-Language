// Dynamic counts for the generated scalar ABI, object calls and the fallback.
// With --dev compile without release rewriting. No image is written to disk.
import {strict as assert} from "node:assert"
import {readFileSync as read} from "node:fs"
import {fileURLToPath} from "node:url"
import {openCompiler} from "../web/compiler.mjs"
import {machine} from "../tests/isa/host.mjs"

process.chdir(fileURLToPath(new URL("../",import.meta.url)))
const compile=await openCompiler(read("bin/jalc.wasm"))
const release=!process.argv.includes("--dev")
const reel=read("examples/reel.jal","utf8").split("main noalloc")[0]
const programs=[
  ["branch","g(a,b)={a<b=>a+1;b*3-a;}main=g(7,9);",8],
  ["calls","g(a,b)={a<b=>a+1;b*3-a;} h(n,m)={k:=g(n,m);k->k^m;g(k+2,n-3);}main=h(7,9);",4],
  ["sum","sum(a,b,c,d,e,f)=a+b+c+d+e+f;main=sum(1,2,3,4,5,27);",42],
  ["gcd","gcd(a,b)={b==0=>a;next b,a%b;}main=gcd(1071,462);",21],
  ["loop","acc(n,x)={n==0=>x;next n-1,((x^n)*7+3)&255;}main=acc(100,42);",
    (()=>{let x=42;for(let n=100;n;n--)x=((x^n)*7+3)&255;return x})()],
  ["nest","g(x)=x*2+1;h(a,b)=a-b;main=h(g(28),g(7));",42],
  ["fib","fib(n)={n<2=>n;fib(n-1)+fib(n-2);}main=fib(10);",55],
  ["checked","f(n)?={n==0=>fail 71;n+1;}g(n)?=f(n)?+f(n+1)?;main=g(19)?+1;",42],
  ["reel",reel+"main noalloc={r:=Reel(100,15,4,3,15);edit r.trim(108)?;edit r.resize(12)?;"+
    "edit r.reserve(33)?;r.count()+r.available();}",42]
]
const rows=[]
for(const [name,source,expected] of programs) {
  const wasm=compile(source,"wasm32",{release})
  assert.equal(new WebAssembly.Instance(new WebAssembly.Module(wasm)).exports.main(),expected,name)
  for(const os of ["linux","macos","windows"])for(const arch of ["arm64","x64"]) {
    const target=os+"-"+arch
    const image=Buffer.from(compile(source,target,{release}))
    const bytes=os==="linux"?image.length-256:image.readUInt32LE(os==="macos"?216:400)
    const run=machine(target,image)
    const {profile,steps,status,stdout}=run(undefined,{profile:true})
    assert.equal(status,expected,target+" "+name)
    assert.equal(stdout.length,0)
    assert.equal(run().steps,steps)
    rows.push({name,target,bytes,steps,...profile})
  }
}
if(process.argv.includes("--json"))console.log(JSON.stringify(rows))
else console.table(rows.filter(row=>row.target.startsWith("linux")))
