import {strict as assert} from "node:assert"
import {readFileSync as read, readdirSync} from "node:fs"
import {wideCleanup} from "./defer.mjs"
import {machine} from "./isa/host.mjs"
import {joinSources, targets} from "../web/compiler.mjs"

const pack=(...parts)=>Buffer.concat(parts.map(part=>Buffer.from(part)))
const bytes=(...values)=>Buffer.of(...values)
const hashInput=Buffer.from(Array.from({length:256},(_,i)=>i))
const relation = `rule total(free,held)=free+held;
main={
    free:=20; held:=4;
    keep total(free->?,held->held+7) else 65;
    print free; print held; 0;
}`

function expectRun(run, input, status, expected, options) {
  const result=run(Buffer.from(input), options)
  assert.equal(result.status,status)
  if(expected!==null)assert.deepEqual(result.stdout,Buffer.from(expected))
  assert.equal(result.stderr.length,0)
  return result
}

// These checks never replace an OS loader test. They independently execute
// instructions from the final images, never the compiler's intermediate form.
export function verifyMachines({seeds, compilerSource, compiler, j0, listing, build, execute, source, deep}) {
  const assembly=read("compiler/assembler.jas")
  const orderFiles=readdirSync("examples/orders").filter(p=>p.endsWith(".jal")).sort()
  const orders=joinSources(orderFiles.map(name=>read("examples/orders/"+name)))
  const programs=[
    [read("tests/view-arguments.jal"),[bytes(0,1,4,3),bytes(1,3),bytes(2),bytes(3,1,3),bytes(4,1),bytes(5,2),bytes(6,4),bytes(7,2),bytes(13)],
      [bytes(0,0,6,0),bytes(1,4),bytes(3,0,5),bytes(4,2),bytes(5,4),bytes(6,5),bytes(7,3),...[8,10,11,12].map(n=>bytes(n))]],
    [source("slices"),[bytes(2,0,0,0,65,66,1,0,0,0,67),bytes(255,255,255,255)]],
    [read("tests/slices.jal"),[bytes(0,2,6,1,3,0),bytes(1,0,5,2,5),bytes(2,0,5),bytes(3,1),bytes(5,3),bytes(6,2),bytes(12),bytes(14)],
      [bytes(0,1,5,0,5,0),bytes(1,2,7,5,4),bytes(2,0,6),bytes(3,2),bytes(4,5),bytes(5,4),bytes(6,4),...[7,8,10,11,13].map(n=>bytes(n))]],
    [read("tests/bools.jal"),[bytes(),bytes(1,0,255,5,0),Buffer.alloc(260,1),Buffer.alloc(261,0)]],
    [read("tests/pool.jal"),["",bytes(66,42,68,0,70,60,76,82),"B1B2Wab","B0W","B!FZCR"]],
    [read("tests/text.jal"),[bytes(0),pack([1],"你好"),bytes(2),bytes(3,1,4),bytes(4,2,1,2,1,2),
       bytes(4,4,1,2,3,4,1,2,3,5),bytes(5)],[bytes(3,0,7),bytes(3,4,3)]],
    [source("substitute"),["","Hi, {{name}}! 你好，{{name}}。","{{name}}{{name}}","{{name}"]],
    [source("window"),[bytes(),Buffer.alloc(8,255),hashInput,Buffer.alloc(1027,65)]],
    [source("paths"),["","A2B1C0D0E0","A2B0","A1".repeat(32)+"B0"]],
    [read("tests/defer.jal"),Array.from({length:12},(_,i)=>bytes(i))],
    [wideCleanup(127,true),[""]],
    [source("select"),[bytes(),bytes(1,65,10,0,66,20,1,67,30),bytes(1,2),Buffer.alloc(771,1)]],
    [source("runs"),["",bytes(0,0,0,2,3,3),Buffer.alloc(257,17)]],
    [read("tests/each.jal"),[bytes(0,2,8),bytes(0,8,2),bytes(1,1,6),bytes(2,1,8),bytes(3,0,9),
                              bytes(4,1,7),bytes(5,1,8),bytes(6,1,4)],
                            [bytes(1,2,13),bytes(2,4,3),bytes(3,2,13),bytes(4,2,10),bytes(5,0,11),bytes(6,3,2)]],
    [source("rotate"),[bytes(2,97,98,99,100,101,102),bytes(0),bytes()]],
    [read("tests/edit.jal"),[bytes(0,0,6,1),bytes(1,0,6,1),bytes(2,3),bytes(3,1),bytes(4,2),
                              bytes(5,1,4,1),bytes(6,1,4,10,20),bytes(7,1,10),bytes(8,1,2)],
                            [bytes(0,0,7,0),bytes(1,0,7,1),bytes(2,4),bytes(3,3),bytes(4,4),
                              bytes(5,0,4,1),bytes(6,1,7),bytes(7,2,1),bytes(8,1,13)]],
    [read("tests/failures.jal"),[bytes(0,42,21),bytes(0,0,21),bytes(1,0,7,32),bytes(1,12,5,7),
      bytes(2,1,2,3,4,5),bytes(2,1,2,3,255),bytes(3,1,255,42,10),bytes(3,1,2,5),
      bytes(4,42),bytes(4,0),bytes(5,2),bytes(5,0),bytes(6,11),bytes(6,0,14),
      bytes(7,1,0,77),bytes(7,0,0),bytes(8,1,255,4),bytes(9,1,2,3,4,5,6,7,8,9)]],
    ["f(n)?={fail n;}main=f(0)?;",[],[bytes()]],
    [source("packets"),[bytes(3,65,66,67,198),bytes(2,1),bytes(0,0)]],
    [source("save"),["*草稿\n>\n*定稿\n!?\n","*old\n>-!?\n","*old\n>x?\n","*old\n>"]],
    [read("tests/snapshots.jal"),[bytes(0,0,6),bytes(1,2,5),bytes(2,0,3),bytes(3,1,4),bytes(4,2,6),
      ...[5,6,7,9,10].map(n=>bytes(n))],[bytes(0,0,7),bytes(1,0,5),bytes(2,6,5),bytes(3,2,7),bytes(4,6,7),bytes(8)]],
    [source("history"),["123--+9+","","--1-+5+","!"]],
    [read("tests/lists.jal"),[bytes(0),bytes(2,2),bytes(4),bytes(10,0,2,1),bytes(12),bytes(15,42),bytes(16),bytes(19)],
      [bytes(1),bytes(2,3),bytes(3,4),...[5,6,7,8,9,11,13,17,18].map(n=>bytes(n))]],
    [source("bounds"),["cabbcccdf","a",bytes(1,1,0)]],
    [source("answer"),[""]],
    [source("basics"),[""]],
    [source("hello"),[""]],
    [source("copy"),[Buffer.alloc(0),pack(hashInput,hashInput),Buffer.alloc(4097,240)]],
    [source("frames"),[bytes(3,65,66,67,198,1,88,0,0,0),bytes(2,65)]],
    [source("timeline"),["A 0 1 10 100 25\nS 0 30 5\nP\nU\nP\nR\nP\n"]],
    [source("documents"),["A=北京北北京北\nB*北京北\n/AB\n北京北\n文\n?\n-\n?\n+\n>\n"]],
    [orders,[bytes(5,43,65,3,43,66,4,43,65,3,45,65,45,65,43,67,5)]],
    [source("resync"),[bytes(3,165,2,7,65,66,140,165,0,8,8)]],
    [read("tests/rows.jal"),[bytes(1),bytes(6),bytes(0,0,7,1),bytes(0,3,8,2)], [2,3,4,5,7,8].map(n=>bytes(n))],
    [read("tests/storage.jal"),[pack(bytes(0),hashInput)],[1,2,3,4,5].map(n=>bytes(n))],
    [read("tests/native-cases.jal"),[hashInput]],
    ["main={(read==1 or false)==true=>42;0;}",[bytes(1),bytes(2)]],
    ["main={(read==1 and true)==false=>42;0;}",[bytes(1),bytes(2)]],
    ["main={do read%1;read*2+read/8+read%8;}",[bytes(7,19,24,1),bytes(254,0,255,0)]],
    ["main={false and 9/(4-4)==0=>0;read;}",[bytes(42)]],
    [relation,[""]],
    ["main={print 0xffff_ffff; print 0x80000000 >> 31; print 17 % 3; 0;}",[""]]
  ]
  const references=programs.map(([text,inputs,traps=[]])=>{
    const wasm=build(text,"wasm32",{release:true})
    return [...inputs.map(x=>[x,...execute(wasm,Buffer.from(x))]),...traps.map(x=>[x,71,""])]
  })
  assert.deepEqual([...seeds.keys()].sort(),Object.keys(targets).filter(x=>x!=="wasm32"&&x!=="check"&&x!=="macos-system").sort())
  const matrices=Object.keys(targets).filter(t=>t!=="check")
  const probe=source("timeline")
  const expected=Object.fromEntries(matrices.map(t=>[t,build(probe,t,{release:true})]))
  const releaseExamples=["clip","pipeline","pickup","capacity","reel"].map(name=>{
    const src=source(name)
    return [src,Object.fromEntries(matrices.map(t=>[t,build(src,t,{release:true})]))]
  })
  let runs=0,translates=0,bootstraps=0,cycles=0,optimized=0
  // Optionally shard the expensive ISA loop only. Still verify every seed hash.
  const shard=process.argv.find(arg=>arg.startsWith("--machine="))?.slice(10)
  if(shard!==undefined)assert(deep&&seeds.has(shard),"expected --deep --machine=<desktop>")
  const streams=shard?new Map([[shard,seeds.get(shard)]]):seeds
  for(const [name,seed] of streams) {
    const run=machine(name,seed)
    const result=expectRun(run,pack(j0,[0],assembly),0,j0,{chunk:31})
    assert(result.transfers>100)
    expectRun(run,"74#48#0!",0,"J0",{chunk:1,pipe:false})
    expectRun(run,"127 2+ 1-# 88 8388607;8388607.#0!",0,[128,88],{chunk:7})
    expectRun(run,"305419896 8388604:8388604@#0!",0,[120])
    expectRun(run,"0[0[1#]2#]3#0!",0,[3])
    expectRun(run,"1"+"?".repeat(16384),70,"")
    expectRun(run,"{".repeat(8193),70,"")
    for(const bad of ["1 0 /","1 0 %","0[","1 8388608;","8388605@","999999("])expectRun(run,bad,70,"")
    // Both conditional sites occupy the same one of 4096 slots. A hit
    // needs the whole PC, even after nested skips and repeated eviction.
    const first="0[98#0[99#]]65#0[77#]"
    expectRun(run,"0A{a1+A"+first.padEnd(4096)+"0[99#]66#a4<}0!",0,"ABABABAB")
    expectRun(run,"0A{a1+A0[0[99#]97#]a#a4<}0!",0,[1,2,3,4])
    // Every binary handler must reject a missing left operand. The
    // ASCII dispatch table also separates no-operand and unary handlers.
    for(const op of "+-*/%&|^<>=~`:\\;")expectRun(run,"1"+op,70,"")
    for(const op of "AIZ!#,?@.[}(_")expectRun(run,op,70,"")
    for(const invalid of [34,39,127,128,255])expectRun(run,bytes(49,32,50,invalid),70,"")
    expectRun(run,"7A11Z13Eaz+e+#3 1`#9 2~#5 7\\##0!",0,[31,6,2,5,7])
    expectRun(run,"7 4-#7 4*#7 4/#7 4%#7 4&#7 4|#7 4^#0!",0,[3,28,1,3,4,7,3])
    expectRun(run,"4294967295 0>#0 4294967295<#7 7=#0!",0,[1,1,1])
    const diag=run(Buffer.from("69#65!"))
    assert.equal(diag.status,65)
    assert.equal(diag.stdout.length,0)
    assert.equal(diag.stderr.toString(),"E")
    for (const fault of ["read","write"])expectRun(run,"74#0!",73,"",{fault})
    const tag=targets[name]
    let host
    if(deep) {
      const options={maxSteps:12e9,chunk:4093}
      const assembled=expectRun(run,pack(result.stdout,[0],listing),0,compiler,options)
      // The interpreter runs the whole compiler source, plus code
      // signing on Darwin. Keep a bounded J0 watchdog separate from the
      // native rebuilds. Every build still checks the complete output.
      const budget={...options,maxSteps:name.startsWith("macos-")?32e9:24e9}
      const compiled=expectRun(run,pack(assembled.stdout,[0],tag,compilerSource),0,
        build(compilerSource,name),budget)
      console.log("ok ",name,"J0 compiler build,",compiled.steps,"simulated instructions")
      host=compiled.stdout
      cycles+=assembled.steps+compiled.steps
      ++bootstraps
    } else host=build(compilerSource,name)
    const compile=machine(name,host)
    if(deep) {
      const rebuilt=expectRun(compile,pack(tag,compilerSource),0,host)
      const again=expectRun(machine(name,rebuilt.stdout),pack(tag,compilerSource),0,host)
      // Cross-check the release compiler against both the seed and
      // its development counterpart. Then run the optimized compiler
      // on its own source and on a program that solves in three directions.
      const releaseImage=build(compilerSource,name,{release:true})
      const first=expectRun(compile,pack("R",tag,compilerSource),0,releaseImage,{maxSteps:2e9})
      const releaseCompile=machine(name,first.stdout)
      const fixed=expectRun(releaseCompile,pack("R",tag,compilerSource),0,releaseImage,{maxSteps:2e9})
      cycles+=rebuilt.steps+again.steps+first.steps+fixed.steps
      for(const [src,images] of releaseExamples)for(const target of matrices) {
        expectRun(releaseCompile,pack("R",targets[target],src),0,images[target],{chunk:137})
        optimized++
      }
      console.log("ok ",name,"simulated seed, two self-rebuilds and release fixed point,",host.length,releaseImage.length,"bytes")
    }
    for(const t of matrices) {
      expectRun(compile,pack("R",targets[t],probe),0,expected[t],{chunk:137})
      translates++
    }
    const error=expectRun(compile,pack("?",source("conflict.invalid")),65,null)
    assert.match(error.stdout.toString(), /read-only view conflicts/)
    for(const [i,[text]] of programs.entries()) {
      for(const release of [false,true]) {
        const app=machine(name,build(text,name,{release}))
        for (const [input,status,out] of references[i]) {
          expectRun(app,input,status,out,{chunk:17})
          runs++
        }
      }
    }
  }
  console.log("ok ",streams.size,"seed instruction streams,",translates,"compiler host/target pairs,",runs,"simulated application runs")
  if(deep)console.log("ok ",bootstraps,"complete simulated bootstraps,",cycles,"machine instructions in compiler builds,",optimized,"release compiler cross-builds of clip, pipeline, pickup, capacity and reel")
}
