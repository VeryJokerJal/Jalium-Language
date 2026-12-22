// A fixed destination still evaluates the right side first. Compare byte
// and word transfers, overlap, alignment, overflow and disjoint buffers.
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

export function verifyFixedUpdates({all,compile,seedCompile,execute}) {
  adjacentWords({all,compile,seedCompile,execute})
  indexedUpdates({all,compile,seedCompile,execute})
  indexedCosts({compile,seedCompile})
  independentTargets({all,compile,seedCompile,execute})
  let checked=0
  const inputs=[0,1,255,256,257,0x7fffffff,0xfffffffe,0xffffffff]
  for(const [dest,src,dword,sword,mode,amount] of [
    [4,0,1,1,"",0],[1,0,1,1,"",0],[0,1,1,1,"",0],
    [3,1,0,1,"+",13],[0,5,1,0,"-",1],[9,2,0,0,"-%",256],
    [15,8,1,1,"+%",4095],[139,65,0,1,"+",1],[255,135,1,1,"-",1],
    [256,248,1,0,"+",2],[4095,255,1,1,"+%",8192],[5000,4000,0,0,"",0],
    [16383,16384,1,1,"+%",7],[16384,16380,1,1,"+",4096],
    [13,-1,1,1,"+",1],[15,-1,1,1,"-",4095],[137,-1,0,1,"-%",0],
    [10,22,0,1,"+",0],[10,22,1,1,"-",0]
  ]) {
    const from=src<0?"word":`data[${src}${sword?":le32":""}]`
    const to=`data[${dest}${dword?":le32":""}]`
    for(const flag of ["","?"]) {
      const text=`buffer lead[7];buffer data[16400];
        assign(word)${flag}={
          ${src>=0?`data[${src}:le32]->word;`:""}
          ${to}->${from}${mode?mode+amount:""};
          write from data[${dest}..${dest+4}];0;
        }
        main={read into lead[0..4]!=4=>65;assign(lead[0:le32])${flag};}`
      for(const t of all)for(const release of [false,true]){
        const image=Buffer.from(compile(text,t,{release}))
        const label=`${t} ${release} ${text}`
        assert.deepEqual(image,Buffer.from(seedCompile(text,t,{release})),label)
        const run=t==="wasm32"?b=>{
          const [status,stdout]=execute(image,b)
          return {status,stdout}
        }:machine(t,image)
        for(const word of inputs) {
          const bytes=Buffer.alloc(16400)
          const arg=Buffer.alloc(4)
          arg.writeUInt32LE(word)
          if(src>=0)bytes.writeUInt32LE(word,src)
          const v=sword?word:word&255
          const updated=v+(mode.startsWith("-")?-amount:amount)
          let status=0
          if(!mode.includes("%")&&(updated<0||updated>0xffffffff))status=flag?75:71
          if(dword)bytes.writeUInt32LE(updated>>>0,dest)
          else bytes[dest]=updated&255
          if(status===71&&t==="wasm32") assert.throws(()=>run(arg),WebAssembly.RuntimeError,label)
          else {
            const result=run(arg)
            assert.equal(result.status,status,label+" "+word)
            assert.deepEqual(result.stdout,status?Buffer.alloc(0):bytes.subarray(dest,dest+4),label)
          }
          checked++
        }
      }
    }
  }
  const failures=[
    ["data[4:le32]->data[0:le32]+1;", 0xffffffff, 75],
    ["data[4]->data[0:le32]-1;", 0, 75],
    ["data[4:le32]->data[0:le32]+1;", 11, 0]
  ]
  for(const [body,value,status] of failures)for(const t of all)for(const release of [false,true]) {
    const src=`buffer data[8];
      change()?={${body}0;}
      main={
        data[0:le32]->${value};data[4:le32]->0xaa00bb;
        result=change() catch code=>code;
        write from data[4..8];result;
      }`
    const image=Buffer.from(compile(src,t,{release}))
    assert.deepEqual(image,Buffer.from(seedCompile(src,t,{release})))
    const run=t==="wasm32"?()=>{
      const [status,stdout]=execute(image)
      return {status,stdout}
    }:machine(t,image)
    const got=run(Buffer.alloc(0))
    assert.equal(got.status,status,t+" "+body)
    assert.deepEqual(got.stdout,status?Buffer.of(187,0,170,0):Buffer.of(12,0,0,0))
    checked++
  }
  console.log("ok ",checked,"fixed reads, arithmetic, overlap and stores")
}

// Indexed stores may reuse a proof only along a single straight-line
// path. The dynamic index and RHS are read before the write. Verify the
// entire buffer, including the bytes next to every unaligned word.
function indexedUpdates({all,compile,seedCompile,execute}) {
  const cases=[
    ["+%",1],["-%",127],["|",128],["^",255],["&",256],["^",0xffffffff],
    ["+%",0xffffff80],["-%",0x80000000],["<<",0],[">>",17],["*%",5],
    ["+",1],["-",129],["+",0xffffffff],["-",0xffffff80],
    ...["+%","-%","*%","|","^","&","<<",">>","+","-"].map(op=>[op,"x"]),
    ["+",1,1,1,true],["-","x",0,0,true],
    ["^","x",0,1],["-%",1,1,0],["+",5,4,4,false,true],
    ...["*4","*3","*1024","<<2","+1"].flatMap(index=>
      [false,true].map(catchError=>["^","x",0,0,catchError,false,index])),
    ["-","x",0,0,true,false,"+4"],["+",15,0,0,false,true,"*4"]
  ]
  const bytes=48
  let checked=0
  for(const [n,[op,rhs,from=n%2,to=from,fallible=false,entry=false,index=""]] of cases.entries()) {
    for(const width of [1,4]) {
      const address=shift=>"data[p"+index+(shift?"+%"+shift:"")+(width===4?":le32":"")+"]"
      const body=address(to)+"->"+address(from)+op+rhs+";"
      const input="read into data[0..48]!=48=>65;"
      const lead=["","buffer lead[9];","buffer lead[8193];"][n%3]
      const src=lead+"buffer data[48];"+(entry?
        "main={"+input+"p=data[40:le32];x=data[44:le32];"+body+"write from data[0..48];0;}":
        "update(p,x)"+(fallible?"?":"")+"={"+body+"0;}main={"+input+
        "code=update(data[40:le32],data[44:le32])"+(fallible?" catch err=>err":"")+
        ";write from data[0..48];code;}")
      for(const release of [false,true])for(const t of all) {
        const label=t+" "+release+" "+src
        const image=Buffer.from(compile(src,t,{release}))
        assert.deepEqual(image,Buffer.from(seedCompile(src,t,{release})),label)
        const run=t==="wasm32"?buf=>{
          const [status,stdout]=execute(image,buf)
          return {status,stdout}
        }:machine(t,image)
        for(const [p,x,v] of [
          [0,0,0],[1,1,0xffffffff],[2,32,0x80000000],[3,255,0],[9,0xfffffff1,5],
          [7,0xffffffff,0x01020304],[40,0xabcd,0],[bytes-width-Math.max(from,to),7,9],
          [bytes-width-Math.max(from,to)+1,1,2],[0xffffffff,0x80000000,2],
          [0x40000000,91,3],[0x55555556,64,9],[0x80000000,14,6],[11,39,15],[12,120,5]
        ]) {
          const raw=Buffer.alloc(bytes,0x5a)
          const k=Number(index.slice(1))
          const position=index==="<<2"?(p<<2)>>>0:index[0]==="*"?p*k:p+k
          const start=(position+from)>>>0,dest=(position+to)>>>0
          if(start<36)raw.writeUInt32LE(v,start)
          raw.writeUInt32LE(p,40)
          raw.writeUInt32LE(x,44)
          const expected=Buffer.from(raw)
          let status=0
          if(position>0xffffffff)status=fallible?75:71
          else if(start>bytes-width||dest>bytes-width)status=71
          else {
            const a=raw.readUIntLE(start,width),b=rhs==="x"?x:rhs
            const r={"+%":a+b,"-%":a-b,"*%":Math.imul(a,b),
              "+":a+b,"-":a-b,"^":a^b,"&":a&b,"|":a|b,"<<":a<<b,">>":a>>>b}[op]
            if((op==="+"||op==="-")&&(r<0||r>0xffffffff))status=fallible?75:71
            else if(width===4)expected.writeUInt32LE(r>>>0,dest)
            else expected[dest]=r&255
          }
          const where=label+" p="+p+" x="+x
          if(t==="wasm32"&&status===71)assert.throws(()=>run(raw),WebAssembly.RuntimeError,where)
          else {
            const out=run(raw)
            assert.equal(out.status,status,where)
            assert.deepEqual(out.stdout,status===71?Buffer.alloc(0):expected,where)
          }
          checked++
        }
      }
    }
  }
  console.log("ok ",checked,"indexed updates, checked errors and disjoint destinations")
}

// Identical local indices in different buffers or on opposite sides
// of a branch do not justify reusing a checked address.
function independentTargets({all,compile,seedCompile,execute}) {
  const raw=Buffer.from([13,27,38,41,73,106,142,169])
  for(const [dest,rhs,pos,source,setup=""] of [
    ["b[p]","a[p]",4,0],["a[p]","b[p]",0,4],
    ["a[p]","a[q]",0,1],["a[q]","a[p]",1,0],
    ["a[p]","a[p:le32]",0,0],["a[p]","v",0,1,"v={p==0=>a[q];b[p];};"]
  ]) {
    const src="buffer a[4];buffer b[4];"+
      "change(p,q)={"+setup+dest+"->"+rhs+"^23;0;}"+
      "main={read into a[0..4]!=4=>65;read into b[0..4]!=4=>65;"+
      "do change(0,1);write from a[0..4];write from b[0..4];0;}"
    const expected=Buffer.from(raw)
    expected[pos]=raw[source]^23
    for(const target of all)for(const release of [false,true]) {
      const image=Buffer.from(compile(src,target,{release}))
      assert.deepEqual(image,Buffer.from(seedCompile(src,target,{release})),target+" "+src)
      if(target==="wasm32")assert.deepEqual(execute(image,raw),[0,expected])
      else {
        const out=machine(target,image)(raw)
        assert.equal(out.status,0)
        assert.deepEqual(out.stdout,expected,target+" "+src)
      }
    }
  }
}

// Keep the complete program under an instruction and stack budget.
// Measure both paths because their frame and return conventions differ.
function indexedCosts({compile,seedCompile}) {
  const source=`buffer data[2048];
    a(p,x)={data[p:le32]->data[p:le32]^x;data[p];}
    b(p,x)={data[p+%1:le32]->data[p+%1:le32]^x;data[p];}
    c(p)={data[p]->data[p]+%1;data[p];}
    d(p)={data[p:le32]->data[p:le32]+1;data[p];}
    e(p,x)={data[p:le32]->data[p:le32]-x;0;}
    main={v=read;a(v,1)+%b(v,2)+%c(v)+%d(v)+%e(v,2);}`
  for(const [target,release,steps,moves,peak,traffic] of [
    ["linux-arm64",false,106,16,48,118],["linux-arm64",true,97,17,16,66],
    ["linux-x64",false,99,14,40,245],["linux-x64",true,93,18,16,193]
  ]) {
    const image=Buffer.from(compile(source,target,{release}))
    assert.deepEqual(image,Buffer.from(seedCompile(source,target,{release})))
    const run=machine(target,image)
    for(const index of [0,1,9,254]) {
      const out=run(Buffer.of(index),{profile:true})
      const p=out.profile
      const label=target+" release="+release+" index="+index
      assert.equal(out.status,7,label)
      assert(out.steps<=steps,label+" instructions "+out.steps)
      assert(p.regMoves<=moves,label+" moves "+p.regMoves)
      assert(p.peak<=peak,label+" peak "+p.peak)
      assert(p.stackLoad+p.stackStore<=traffic,label+" stack bytes "+(p.stackLoad+p.stackStore))
    }
  }
}

// Pair only adjacent, independently valid words held in distinct registers.
// A store may reuse its source. Unaligned and out-of-range encodings take
// the ordinary path. The last signed LDP offset is 63 four-byte words.
function adjacentWords({all,compile,seedCompile,execute}) {
  let checks=0
  for(const [offset,delta] of [[0,4],[1,4],[4,8],[8,0],[252,4],[256,4]]) {
    const src=`buffer buf[272];main={
      read into buf[0..272]!=272=>65;
      a=buf[${offset}:le32];b=buf[${offset+delta}:le32];
      buf[${offset}:le32]->b;buf[${offset+delta}:le32]->a;
      write from buf[0..272];0;
    }`
    const opts={release:true}
    for(const target of all) {
      const image=Buffer.from(compile(src,target,opts))
      assert(image.equals(Buffer.from(seedCompile(src,target,opts))),target+" paired words")
      const run=target==="wasm32"?null:machine(target,image)
      if(target.endsWith("arm64")) {
        const base=target.startsWith("windows")?26:20
        for(const [code,x,y] of [[0x29400260,base,base+1],[0x29000260,base+1,base]]) {
          const bits=Buffer.alloc(4)
          bits.writeUInt32LE(code+((offset&255)<<13)+y*1024+x)
          const eligible=delta===4 && !(offset&3) && offset<=252
          assert.equal(image.includes(bits),eligible,target+" pair "+offset+" "+delta+" "+bits.toString("hex"))
        }
      }
      for(const step of [0,1,31,176,255]) {
        const input=Buffer.from(Array.from({length:272},(_,i)=>step*i+(i>>3)))
        const expected=Buffer.from(input)
        const a=input.readUInt32LE(offset),b=input.readUInt32LE(offset+delta)
        expected.writeUInt32LE(b,offset)
        expected.writeUInt32LE(a,offset+delta)
        const result=run?run(input,{chunk:7}):null
        assert.deepEqual(result?[result.status,result.stdout]:execute(image,input),[0,expected])
        ++checks
      }
    }
  }
  console.log("ok ",checks,"adjacent word transfers and ARM64 pair offsets")
}
