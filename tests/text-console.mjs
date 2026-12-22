import { strict as assert } from "node:assert"
import { runConsole } from "../web/console.mjs"
import { targets } from "../web/compiler.mjs"
import { machine } from "./isa/host.mjs"

const imports="use Std.Text as T;use Std.IO.Console as C;use Std.Memory as M;use Std.Collections as L;"
const demoOutput="3\n4\n14\n2\n3\n11\n"+"你好，Jalium👍🏽！\n甲\n\n👩‍💻\n\n".repeat(2)+"合计 0.3 元\n"
const greeting="你好，{{name}}👍🏽！"
const rendered="你好，Jalium👍🏽！"

function byteCases({compile,execute,stdlib}) {
  // Binary input may split a UTF-8 sequence or CRLF. On either
  // error the whole destination, including its sentinel, stays intact.
  const src=`use Std.Text;
    buffer data[11];buffer ranges[12]:Text.Range;
    main noalloc = {
      delimiter=read+256*read;
      limit=read;
      n=read into data[0..11];
      each i<12 {ranges[i]->Text.Range(37,91);}
      count=Text.splitByteInto(edit ranges[0..limit],data[0..n],delimiter) catch e=>e;
      print count;
      each i<12 {r=ranges[i]; write r.start; write r.end;}
      0;
    }`
  const cases=[]
  function add(key,data,limit=12) {
    const input=Buffer.concat([Buffer.of(key,key>>>8,limit),data])
    const valid=[]
    let start=0
    for(let i=0;i<=data.length;i++)if(i===data.length||data[i]===key){
      valid.push(start,i)
      start=i+1
    }
    const count=valid.length/2
    const status=key>255?65:count>limit?75:count
    const body=Array.from({length:24},(_,i)=>i%2?91:37)
    if(status===count)body.splice(0,valid.length,...valid)
    cases.push([input,Buffer.concat([Buffer.from(status+"\n"),Buffer.from(body)])])
  }
  for(let key=0;key<256;key++){
    add(key,Buffer.of(key,255,0,13,10,key,key,0xcc,0x81,46,key))
    add(key,Buffer.alloc(11,key),11)
  }
  for(const key of [0,13,255,256,65535])for(const limit of [0,1,12]){
    add(key,Buffer.alloc(0),limit)
    add(key,Buffer.of(13,10,0xff,0),limit)
  }
  for(const release of [false,true]) {
    for(const target of Object.keys(targets).filter(t=>t!=="check"&&t!=="macos-system")){
      const image=Buffer.from(compile(src,target,{release,stdlib}))
      const wasm=target==="wasm32"
      const run=wasm?input=>execute(image,input):machine(target,image)
      for(const [input,expected] of cases){
        const result=run(input)
        if(wasm)assert.deepEqual(result,[0,expected.toString()],target)
        else {
          assert.equal(result.status,0,target)
          assert.deepEqual(result.stdout,expected,target)
        }
      }
    }
  }
  const narrow="use Std.Text;buffer a[5]:Text.Range;buffer b[4];"+
    "main noalloc={n=read into b[0..4];Text.splitByteInto(edit a,b[0..n],44)?;}"
  const full=narrow.replace("splitByteInto","splitInto").replace(",44)",',",")')
  for(const target of ["wasm32","linux-arm64","linux-x64"]) {
    const size=s=>compile(s,target,{release:true,stdlib}).length
    assert(size(narrow)+5000<size(full),target+" byte split retained grapheme data")
  }
}

function textCases({check,invalid}) {
  check(imports+`
    buffer out[26];
    buffer short[25];
    buffer parts[3]:T.Range;
    fixed()? noalloc={
      do M.failAfter(0);
      do M.fill(edit short,42)?;
      print T.replaceInto(edit short,"${greeting}","{{name}}","Jalium") catch e=>e;
      each c in short { c!=42 => fail 90; }
      print T.replaceInto(edit short,"aaa","a","\\xff") catch e=>e;
      each c in short { c!=42 => fail 91; }
      n=T.replaceInto(edit out,"${greeting}","{{name}}","Jalium")?;
      print n;
      do C.writeLine(out[0..n]);
      do T.splitInto(edit parts,"aa,b,c",",")?;
      print T.splitInto(edit parts,",,,",",") catch e=>e;
      parts[0].end!=2 or parts[1].start!=3 or parts[2].end!=6 => fail 92;
      print T.splitInto(edit parts,"abc","") catch e=>e;
      print T.replaceInto(edit short,"abc","","A") catch e=>e;
      do M.allowAllocations();
      0;
    }
    main={do fixed()?;M.allocations();}
  `,0,"75\n65\n26\n"+rendered+"\n75\n65\n65\n")
  check(imports+`
    buffer out[128];
    main noalloc={
      print T.length("á🇨🇳👨‍👩‍👧‍👦")?;
      print T.find("á🇨🇳👨‍👩‍👧‍👦","🇨🇳")?;
      print T.find("á🇨🇳👨‍👩‍👧‍👦","👩") catch e=>e;
      print T.findCodePoint("á","́")?;
      print T.findBytes("á","́")?;
      print T.findBytes("\\xff\\x00","\\x00")?;
      print T.find("","")?;
      print T.find("好","")?;
      print T.find("好","我") catch e=>e;
      print T.findCodePoint("a\\xff","a") catch e=>e;
      r=T.sliceCodePoints("你👍🏽好",2,3)?;
      print r.start; print r.end;
      n=T.sliceInto(edit out,"你👍🏽好",1,2)?;
      do C.writeLine(out[0..n]);
      print T.sliceInto(edit out,"你👍🏽好",2,1) catch e=>e;
      print T.sliceInto(edit out,"你👍🏽好",3,3)?;
      print T.sliceInto(edit out,"你👍🏽好",0,4) catch e=>e;
      print T.replaceInto(edit out,"á","a","x")?;
      do C.writeFormatBytes("ababa","aba","x")?;
      0;
    }
  `,0,"3\n1\n66\n1\n1\n1\n0\n0\n66\n65\n7\n11\n👍🏽\n75\n0\n75\n3\nxba")
  check(imports+`
    buffer tmp[24];
    run()?={
      a=T.substring("你👍🏽好",1,2)?;
      print T.copyInto(edit tmp,a)?;
      do C.writeSharedLine(a)?;
      x=T.replace("aaa","aa","x")?;
      do C.writeSharedLine(x)?;
      y=T.replace("nil","bad","x")?;
      do C.writeSharedLine(y)?;
      z=T.split("",",")?;
      print L.count(z)?;
      empty=L.sharedListAt(z,0)?;
      print M.sharedLength(empty);
      parts=T.split("a--b----c--","--")?;
      print L.count(parts)?;
      second=L.sharedListAt(parts,1)?;
      do L.reset(parts);
      do C.writeSharedLine(second)?;
      0;
    }
    main={do run()?;M.liveBlocks();}
  `,0,"8\n👍🏽\nxa\nnil\n1\n0\n5\nb\n")
  // Each token remains a whole grapheme when concatenated. Include keys
  // that occur inside tokens and must never split them.
  const tokens=["a","á","🇨🇳","👍🏽","👨‍👩‍👧‍👦","你","\0","好","é","🏠"]
  const keys=[...tokens,"👍","🏽","👨","́","🇨","🇳","👧"]
  const input=[], output=[]
  let seed=225
  function pick(n) {
    seed=(Math.imul(seed,1664525)+1013904223)>>>0
    return seed%n
  }
  for(let i=0;i<4096;i++) {
    const row=Array.from({length:pick(11)},()=>tokens[pick(tokens.length)])
    const key=keys[pick(keys.length)], src=row.join("")
    input.push(Buffer.of(Buffer.byteLength(src),Buffer.byteLength(key)),Buffer.from(src+key))
    const fields=[""]
    for(const t of row) {
      if (t===key) fields.push("")
      else fields[fields.length-1]+=t
    }
    const at=row.indexOf(key)
    output.push(row.length,at<0?66:at,fields.join("✨"),fields.length,...fields)
  }
  check(imports+`
    buffer out[256];
    buffer row[255];
    buffer marker[32];
    buffer bytes[256];
    buffer ranges[16]:T.Range;
    compare(src:[u8],key:[u8],value:[u8],report:bool)?={
      result=T.replace(src,key,value)?;
      a=T.replaceInto(edit out,src,key,value)?;
      b=T.copyInto(edit bytes,result)?;
      a!=b or out[0..a]!=bytes[0..b] => fail 80;
      pieces=T.split(src,key)?;
      n=T.splitInto(edit ranges,src,key)?;
      n!=L.count(pieces)? => fail 81;
      when report {
        print T.length(src)?;
        print T.find(src,key) catch e=>e;
        do C.writeLine(out[0..a]);
        print n;
      }
      each i<n {
        item=L.sharedListAt(pieces,i)?;
        r=ranges[i];
        size=T.copyInto(edit bytes,item)?;
        bytes[0..size]!=src[r.start..r.end] => fail 82;
        when report { do C.writeLine(bytes[0..size]); }
      }
      0;
    }
    extra()?={
      do compare("",",","",false)?;
      do compare(",a,,b,",",","👍🏽",false)?;
      do compare("🇨🇳á🇨🇳","🇨🇳","",false)?;
      do compare("ááa","a","aa",false)?;
      do compare("🇨🇳👩‍💻💻","💻","x",false)?;
      do compare("ababa","aba","abab",false)?;
      do compare("a\\x00b\\x00","\\x00","🇨🇳",false)?;
      0;
    }
    main [round=0]={
      when round==0 { do extra()?; }
      n=read;
      n==256 => M.liveBlocks();
      m=read;
      read into row[0..n]!=n => 83;
      read into marker[0..m]!=m => 84;
      do compare(row[0..n],marker[0..m],"✨",true)?;
      M.liveBlocks()!=0 => 85;
      next round+1;
    }
  `,0,output.join("\n")+"\n",Buffer.concat(input))
  invalid(imports+'main noalloc={x=T.split("a,b",",")?;0;}',/may allocate/)
  invalid(imports+'main noalloc={x=C.readLine()?;0;}',/may allocate/)
  invalid("use Std.IO.Console;main=Text.length(\"abc\")?;",/type mismatch/)
  check('use Std.IO.Console.write as emit;main=emit("OK");',2,"OK")
}

function inputCases({compile,check,execute,stdlib}) {
  const source=imports+`
    buffer line[4];
    fixed()? noalloc={
      n=C.readLineInto(edit line)?;
      do C.writeLine(line[0..n]);
      0;
    }
    automatic()?={
      a=C.readLine()?;
      do C.writeSharedLine(a)?;
      0;
    }
    main={
      mode=read;
      each i<3 {
        when mode==0 {print fixed() catch e=>e;}
        when mode==1 {print automatic() catch e=>e;}
      }
      M.liveBlocks();
    }`
  const bad=[[0x80],[0xc0,0x80],[0xe2],[0xe2,0x41],[0xe0,0x80,0x80],
    [0xed,0xa0,0x80],[0xf4,0x90,0x80,0x80],[0xf5,0x80,0x80,0x80],[0xff]]
  for(const release of [false,true]) {
    const image=compile(source,"wasm32",{stdlib,release})
    for(const mode of [0,1]) {
      function run(data,want) {
        const input=Buffer.concat([Buffer.of(mode),Buffer.from(data)])
        assert.deepEqual(execute(image,input),[0,want])
      }
      run("","66\n66\n66\n")
      run("\r\n\n","\n0\n\n0\n66\n")
      run("👍\r\nx\ry\nend\r","👍\n0\nx\ry\n0\nend\r\n0\n")
      run("\0x\nZ","\0x\n0\nZ\n0\n66\n")
      run("你👍\nOK\n",mode?"你👍\n0\nOK\n0\n66\n":"75\nOK\n0\n66\n")
      for(const invalid of bad)
        run([...invalid,13,10,79,75,10],"65\nOK\n0\n66\n")
    }
  }
  const failures=imports+`
    line()?={x=C.readLine()?; M.sharedLength(x);}
    split()?={x=T.split(",ab,,🦊,",",")?; L.count(x)?;}
    main={
      limit=read;
      do M.failAfter(limit);
      print line() catch e=>e;
      do M.allowAllocations();
      print line()?;
      do M.failAfter(limit);
      print split() catch e=>e;
      M.liveBlocks();
    }`
  for(const release of [false,true]) {
    const image=compile(failures,"wasm32",{stdlib,release})
    for(let i=0;i<=6;i++) {
      const input=Buffer.concat([Buffer.of(i),Buffer.from("x".repeat(100)+"\r\nOK\n")])
      assert.deepEqual(execute(image,input),[0,(i<3?77:100)+"\n2\n"+(i<6?77:5)+"\n"])
    }
  }
  check(imports+`
    buffer buf[2];
    run()?={
      x=M.bytes("\\xc0\\x80")?;
      do M.fill(edit buf,42)?;
      print T.copyInto(edit buf,x) catch e=>e;
      print buf[0];print buf[1];
      print C.writeFormat("no {} prefix","{}",x) catch e=>e;
      0;
    }
    main={do run()?;M.liveBlocks();}
  `,0,"65\n42\n42\n65\n")
}

function hosts({compile,code,stdlib,execute}) {
  const text=code("compat/text.jal"), echo=code("compat/console.jal")
  const sample="á🇨🇳👨‍👩‍👧‍👦你👍🏽好"
  const input=Buffer.from(sample+"\r\n\n"+sample), output=Buffer.from(sample+"\n\n"+sample+"\n")
  for(const release of [false,true]) {
    for(const name of Object.keys(targets)) {
      const demo=compile(text,name,{stdlib,release})
      const lines=compile(echo,name,{stdlib,release})
      if (name==="wasm32") {
        assert.deepEqual(execute(demo),[0,demoOutput])
        const module=new WebAssembly.Module(lines)
        for (const chunk of [1,2,3,4,7,31]) {
          let pos=0
          const out=[]
          assert.equal(runConsole(module,{bufferSize:17,
            readInto(bytes) {
              const n=Math.min(chunk,bytes.length,input.length-pos)
              bytes.set(input.subarray(pos,pos+n)); pos+=n
              return n
            },
            writeFrom(bytes) {
              const n=Math.min(2,bytes.length)
              out.push(...bytes.subarray(0,n))
              return n
            }
          }),0)
          assert.deepEqual(Buffer.from(out),output)
        }
        assert.equal(runConsole(module),74)
        assert.equal(runConsole(module,{readInto:()=>0}),0)
        assert.equal(runConsole(module,{readInto:()=>-1}),73)
        assert.equal(runConsole(module,{readInto(){throw Error("I/O")}}),73)
        const outputOnly=new WebAssembly.Module(demo)
        for(const [sentinel,expected] of [[257,74],[258,73]]) {
          let reads=0
          const env={read:()=>reads++===0?65:sentinel,write:()=>assert.fail("partial line")}
          assert.equal(new WebAssembly.Instance(module,{env}).exports.main(),expected)
        }
        let writes=0
        assert.equal(runConsole(outputOnly,{writeFrom:()=>writes++===0?1:0}),73)
        assert.equal(writes,2,"a failed write must not be replayed by the final flush")
        let retryRead=true, retryWrite=true, offset=0
        const out=[]
        const interrupted=Object.assign(new Error("interrupted"),{code:"EINTR"})
        assert.equal(runConsole(module,{
          readInto(bytes) {
            if(retryRead) {retryRead=false; throw interrupted}
            if(offset===input.length) return 0
            bytes[0]=input[offset++]
            return 1
          },
          writeFrom(bytes) {
            if(retryWrite) {retryWrite=false; throw interrupted}
            out.push(...bytes)
            return bytes.length
          }
        }),0)
        assert.deepEqual(Buffer.from(out),output)
        assert.equal(runConsole(outputOnly,{writeFrom:()=>0}),73)
        assert.equal(runConsole(outputOnly,{writeFrom:b=>b.length+1}),73)
        assert.equal(runConsole(outputOnly,{}),74)
      } else if (name!=="check" && name!=="macos-system") {
        const render=machine(name,Buffer.from(demo)), run=machine(name,Buffer.from(lines))
        const formatted=render(undefined,{chunk:2})
        assert.equal(formatted.status,0,name)
        assert.equal(formatted.stdout.toString(),demoOutput,name)
        const echoed=run(input,{chunk:1})
        assert.equal(echoed.status,0,name)
        assert.deepEqual(echoed.stdout,output,name)
        assert.equal(run(input,{fault:"read"}).status,73,name)
        assert.equal(render(undefined,{fault:"write"}).status,73,name)
      }
    }
  }
}
export function verifyTextConsole(options) {
  textCases(options)
  byteCases(options)
  inputCases(options)
  hosts(options)
  console.log("ok  Std.Text and Console, 542 binary splits per target and mode, 4096 rows per mode, fixed and managed results, Unicode, line recovery, host failures and short transfers")
}
