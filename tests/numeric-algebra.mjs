// The independent oracle reads each source immediately before writing
// its destination. It covers true loop-carried aliases and partial writes
// on failure, as well as non-associative sums and NaN payload boundaries.
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

// Check relocation in the loaded image as well as the language-visible
// result. A dead owner precedes the arrays. Text and list headers follow.
function verifyAlignment({all,directCompile,seedCompile,execute}) {
  let checks=0
  for(const release of [false,true])for(const list of [false,true]) {
    const src=`buffer tag[5];${release?"buffer unused[11];":""}
      buffer a[16385]:u32;buffer mid[9];buffer b[8193]:f64;buffer end[2];
      ${list?"list values:u32;":""}
      put(edit v:[u32],edit w:[f64])={
        v[0]->0x12345678;v[v.size-1]->17;
        w[0]->1.25;w[w.size-1]->3.5;0;
      }
      main={
        tag[4]->11;mid[8]->22;end[1]->33;
        do put(edit a[0..a.size],edit b[0..b.size]);
        ${list?"values[]->a[a.size-1];print values[0];":""}
        print "aligned";print tag[4]+mid[8]+end[1];print a[0]+a[a.size-1];
        print bits(b[0]+b[b.size-1],1);0;
      }`
    const stdout=(list?"17\n":"")+"aligned\n66\n305419913\n1074987008\n"
    for(const target of all) {
      const image=Buffer.from(directCompile(src,target,{release}))
      const label=[target,release,list].join(" ")
      if(seedCompile)assert(image.equals(Buffer.from(seedCompile(src,target,{release}))),label)
      if(target==="wasm32") {
        const [code,out]=execute(image,"")
        assert.equal(code,0,label)
        assert.equal(out.toString(),stdout,label)
      } else {
        const a=release&&!list?64:5
        const mid=a+4*16385,b=release&&!list?65664:mid+9
        const end=b+8*8193
        const bytes=Buffer.alloc(end+2)
        bytes[4]=11;bytes[mid+8]=22;bytes[end+1]=33
        bytes.writeUInt32LE(0x12345678,a)
        bytes.writeUInt32LE(17,mid-4)
        bytes.writeDoubleLE(1.25,b)
        bytes.writeDoubleLE(3.5,end-8)
        const result=machine(target,image)(Buffer.alloc(0),{bufferBytes:bytes.length})
        assert.equal(result.status,0,label)
        assert.equal(result.stdout.toString(),stdout,label)
        assert.equal(result.buffers.compare(bytes),0,label+" changed offset "+
          bytes.findIndex((x,i)=>result.buffers[i]!==x))
      }
      checks++
    }
  }
  // Either tight limit must keep the original offsets. Touch both ends
  // so an invalid layout cannot pass by dropping the large array.
  for(const size of [64,1536])for(const target of all.filter(t=>t!=="wasm32")) {
    const src=`buffer tag[5];buffer a[${size*262144-2}]:u32;buffer last[3];
      main={tag[4]->42;a[0]->0x12345678;a[a.size-1]->34;last[2]->8;
        print a[a.size-1]+last[2];print tag[4];print a[0];0;}`
    const image=Buffer.from(directCompile(src,target,{release:true}))
    if(seedCompile)assert(image.equals(Buffer.from(seedCompile(src,target,{release:true}))),target)
    const r=machine(target,image,{large:size>64})(Buffer.alloc(0),{bufferBytes:9})
    assert.equal(r.status,0,target)
    assert.equal(r.stdout.toString(),"42\n42\n305419896\n",target)
    assert.equal(r.buffers.toString("hex"),"000000002a78563412",target)
    checks++
  }
  console.log("ok ",checks,"layout, live arrays, views, text, tight limits and automatic lists")
}

export function verifyNumericAlgebra({all,directCompile,seedCompile,execute}) {
  verifyAlignment({all,directCompile,seedCompile,execute})
  verifyFormulaStores({all,directCompile,seedCompile})
  verifyRecordPitches({all,directCompile,seedCompile})
  let checks=0
  // Compare the complete visible words for each vector prefix, tail,
  // counter transition, invalid tag, metadata alias and failed store.
  // The setter has no package dependency. An extra observable effect
  // on its success path must prevent substitution.
  const source=`buffer data[384]:u32;buffer flat[160]:u32;
    assign(k,j,v)?={
      k==33=>{
        j>=data[1]=>fail 79;
        state=data[5];
        when state!=0 {data[5]->state-1;data[3]->data[3]+%1;}
        data[data[2]+%3+%j]->v;
        v;
      }
      fail 67;
    }
    work(mode,k,x,lo,hi)?={
      when mode==0 {each i in lo..hi {do assign(k,i,x^i)?;}}
      when mode==1 {each i in lo..hi {do assign(k,i,i&x)?;}}
      when mode==2 {each i in lo..hi {do assign(k,i,x|(i*%4591))?;}}
      when mode==3 {each i in lo..hi {do assign(k,i,i*%0x83838383-%x)?;}}
      when mode==4 {each i in lo..hi {do assign(k,i,i)?;}}
      when mode==5 {each i in lo..hi {do assign(k,i,x)?;}}
      when mode==6 {each i in lo..hi {flat[i]->i^x;}}
      when mode==7 {each i in lo..hi {flat[i]->(i*%0x80000003)&x;}}
      when mode==8 {each i in lo..hi {flat[i]->x|i;}}
      0;
    }
    main={
      mode=read;k=read;lo=read;hi=read;
      bound=read;pos=read;active=read;data[1]->bound;
      p={pos==255=>0xfffffffe;pos;};data[2]->p;data[5]->active;
      print work(mode,k,0xc8376bd5,lo,hi) catch e=>e;
      each j<data.size {print data[j];}
      each j<flat.size {print flat[j];}0;
    }`
  const inputs=[]
  for(let mode=0;mode<=8;mode++) {
    for(const n of [0,1,15,16,17,31,32,33,49,63,64,65,80,113,135])
      inputs.push(Buffer.of(mode,33,5,n+5,144,16,0))
    if(mode<6)for(const args of [
      [32,0,137,144,16,1],[33,1,134,140,16,64],[33,8,130,140,16,129],
      [33,0,135,134,16,0],[33,15,112,0,16,0],[33,0,101,144,0,0],
      [33,0,101,144,1,0],[33,0,101,144,2,0],[33,5,101,144,255,0],
      [33,0,101,144,6,1],[33,27,17,144,16,0]])inputs.push(Buffer.of(mode,...args))
  }
  const wasm=directCompile(source,"wasm32",{release:false})
  const reference=inputs.map(input=>{
    const [code,out]=execute(wasm,input)
    assert.equal(code,0,input.toString("hex"))
    return out
  })
  for(const target of all.filter(t=>t.endsWith("arm64"))) {
    const image=Buffer.from(directCompile(source,target,{release:true}))
    if(seedCompile)assert(image.equals(Buffer.from(seedCompile(source,target,{release:true}))),target)
    const marker=Buffer.from("4a09068b4a09038b","hex")
    assert(image.includes(marker),target+" checked store")
    const interpret=machine(target,image)
    for(const [i,input] of inputs.entries()){
      const actual=interpret(input)
      const label=target+" checked store "+input.toString("hex")
      assert.equal(actual.status,0,label)
      assert(actual.stdout.equals(reference[i]),label)
      checks++
    }
    for(const [before,after] of [["data[data[2]","data[4]->data[4]+%1;data[data[2]"],
      ["state!=0","state==0"],["j>=data[1]","j>data[1]"],["j]->v;","j]->v+%1;"]]){
      const different=source.replace(before,after)
      assert.notEqual(different,source)
      const scalar=Buffer.from(directCompile(different,target,{release:true}))
      assert(!scalar.includes(marker),target+" unexpected substitution "+after)
    }
  }
  console.log("ok ",checks,"checked stores, metadata aliases, transitions and tails")
  checks=0
  for(const wide of [false,true])for(const view of [false,true]) {
    const fp=wide?"f64":"f32",size=wide?8:4
    const round=wide?Number:Math.fround
    const words=wide?["7ff0000000000333","fff8000000000abc","7ff0000000000000",
      "fff0000000000000","8000000000000000","0000000000000001","7fefffffffffffff"]:
      ["7f800333","ffc00abc","7f800000","ff800000","80000000","00000001","7f7fffff"]
    const specials=[19,37,53,59,71,89,111]
    const seed=wide?"3.125":"f32.cast(3.125)"
    const factor=wide?"1.0000000000000002":"f32.fromBits(0x3f800001)"
    const numeric=wide?1+2**-52:1+2**-23
    const toWords=x=>`print bits(${x});${wide?`print bits(${x},1);`:""}`
    const a=view?"v":"data"
    const lo=view?3:0
    const src=`buffer data[136]:${fp};
      work(${view?`edit v:[${fp}],`:""}mode,start,end,d,b,k:${fp})={
        when mode==0 {each i in start..end {${a}[d+%i]->k;}}
        when mode==1 {each i in start..end {${a}[d+%i]->${a}[d+%i]+k*${a}[b+%i];}}
        when mode==2 {each i in start..end {${a}[i+d]->${a}[i+d]-${a}[b+i]*k;}}
        when mode==3 {each i in start..end {${a}[d+i]->${a}[b+i]+k*${a}[d+i];}}
        when mode==4 {each i in start..end {${a}[i]->${a}[i]+k*${a}[i];}}
        s:=${seed};
        when mode==5 {each i in start..end {s->s+${a}[b+i]*${a}[d+i];}}
        when mode==6 {each i in start..end {s->s-${a}[i+%d]*${a}[i+%b];}}
        when mode==7 {each i in start..end {s->s+${a}[i]*${a}[i];}}
        when mode==8 {each i in start..end {${a}[b+i]->${fp}.fromBits(0x${words[0]});}}
        ${toWords("s")}0;
      }
      main={
        mode=read;start=read;end=read;bias=read;d={bias==255=>0xffffffff;bias;};b=read;
        each i<136 {data[i]->(${fp}.cast(i%31)-${fp}.cast(13))*${fp}.cast(3);}
        data[1]->${fp}.fromBits(0x${wide?"4340000000000000":"4b800000"});
        data[4]->${fp}.fromBits(0x${wide?"c340000000000000":"cb800000"});
        when read!=0 {${specials.map((p,i)=>`data[${p}]->${fp}.fromBits(0x${words[i]});`).join("")}}
        do work(${view?"edit data[3..131],":""}mode,start,end,d,b,${factor});
        each j<136 {${toWords("data[j]")}}0;
      }`
    function oracle([mode,start,end,bias,b,special]) {
      const d=bias===255?0xffffffff:bias
      const data=Buffer.alloc(size*136)
      const set=(i,x)=>{
        if(Number.isNaN(x))raw(i,wide?"7ff8000000000000":"7fc00000")
        else if(wide)data.writeDoubleLE(x,i*size)
        else data.writeFloatLE(x,i*size)
      }
      const get=i=>wide?data.readDoubleLE(i*size):data.readFloatLE(i*size)
      const raw=(i,h)=>Buffer.from(h,"hex").reverse().copy(data,i*size)
      for(let j=0;j<136;j++)set(j,(j%31-13)*3)
      set(1,wide?2**53:2**24)
      set(4,-get(1))
      if(special)specials.forEach((p,j)=>raw(p,words[j]))
      let s=3.125
      const limit=view?128:136
      for(let i=start;i<end;i++) {
        const l=mode===4||mode===7?i:mode===8?b+i:(d+i)>>>0
        const r=mode===0||mode===4||mode===7||mode===8?l:b+i
        if(l>=limit||r>=limit||([2,3,5].includes(mode)&&d+i>0xffffffff))return {data,status:71}
        const x=get(lo+l),y=get(lo+r)
        if(mode===0)set(lo+l,numeric)
        else if(mode===8)raw(lo+l,words[0])
        else if(mode>=5)s=round(s+(mode===6?-1:1)*round(x*y))
        else if(mode===3)set(lo+l,round(y+round(numeric*x)))
        else set(lo+l,round(x+(mode===2?-1:1)*round(numeric*y)))
      }
      const result=Buffer.alloc(size)
      if(Number.isNaN(s))Buffer.from(wide?"7ff8000000000000":"7fc00000","hex").reverse().copy(result)
      else if(wide)result.writeDoubleLE(s)
      else result.writeFloatLE(s)
      const all=Buffer.concat([result,data])
      return {data,status:0,stdout:Buffer.from(Array.from({length:all.length/4},(_,i)=>
        all.readUInt32LE(4*i)+"\n").join(""))}
    }
    const cases=[]
    for(let mode=0;mode<=8;mode++) {
      for(const n of [0,1,2,3,4,5,7,8,9,12,15,16,17,23,31,32,33,63,64,65,95,96,97,127,128,129,136,137])
        for(const [d,b,special] of [[0,0,0],[11,3,0],[1,8,1],[4,4,1]])cases.push([mode,n%3,n,d,b,special])
      for(const args of [[13,3,8,0,0],[0,17,255,2,0],[1,102,255,0,0],[9,87,7,4,1],
        [2,53,8,15,0],[0,36,63,0,0],[0,36,0,63,1]])cases.push([mode,...args])
    }
    const expected=cases.map(oracle)
    const wasm=directCompile(src,"wasm32",{release:false})
    for(const [i,ref] of expected.entries()) {
      const input=Buffer.from(cases[i])
      if(ref.status)assert.throws(()=>execute(wasm,input),WebAssembly.RuntimeError)
      else {
        const label=fp+" reference "+view+" "+cases[i]
        const [code,out]=execute(wasm,input)
        assert.equal(code,0,label)
        assert(out.equals(ref.stdout),label+" byte "+out.findIndex((v,j)=>ref.stdout[j]!==v))
      }
    }
    for(const target of all.filter(t=>t.endsWith("arm64"))) {
      const image=Buffer.from(directCompile(src,target,{release:true}))
      if(seedCompile)assert(image.equals(Buffer.from(seedCompile(src,target,{release:true}))),target)
      for(const op of [wide?0x6e70dc84:0x6e30dc84,wide?0x6cc108e1:0x2cc108e1,
                       ...(view?[0x8b07026a]:[])]) {
        const word=Buffer.alloc(4)
        word.writeUInt32LE(op)
        assert(image.includes(word),target+" "+fp+" "+view+" missing "+op.toString(16))
      }
      const run=machine(target,image)
      for(const [i,ref] of expected.entries()) {
        const label=[target,fp,view,...cases[i]].join(" ")
        const actual=run(Buffer.from(cases[i]),{bufferBytes:ref.data.length})
        assert.equal(actual.status,ref.status,label)
        assert.equal(Buffer.compare(actual.buffers,ref.data),0,label+" byte "+
          ref.data.findIndex((v,j)=>actual.buffers[j]!==v))
        if(!ref.status)assert(actual.stdout.equals(ref.stdout),label+" sum")
        checks++
      }
    }
  }
  console.log("ok ",checks,"ordered dot products, aliased updates, fills and interrupted ranges")
}

// Parse neither raw copies nor memory-dependent terms as arithmetic.
// A trap exposes exactly the already stored values, even for a slice
// shorter than a single output group.
function verifyFormulaStores({all,directCompile,seedCompile}) {
  const terms=["x+y*y","x/y","x","y","f64.sqrt(x)","0.0-x",
    "x*y-y*x","f64.fromBits(0xfff0123456789abc)","x+z","0.0","z*x-y",
    "z+(x/y)*(y-0.5)","z","y*0.25","x*y+z","x+1.0","y+2.0","x-z","x*y"]
  const cases=[["0x4008000000000000","0x3ff0000000000000"],
    ["0x8000000000000000","0"],["0x7ff0000000000000","0xfff0000000000000"],
    ["0xfff1000000000001","0x7ff8000000000075"],["1","0x8000000000000001"]]
  const func=(fixed,checked,alt)=>{
    const code=terms.map((v,i)=>{
      const dest=fixed?String(3+i):!i?"index":"index"+(checked?"+":"+%")+i
      if(alt&&i===3)return "when skip==0 {w["+dest+"]->y;}"
      if(alt&&i===8)v="w[3]+x"
      return "w["+dest+"]->"+v+";"
    }).join("\n")
    return `put(edit w:[f64],index,x:f64,y:f64,skip)?={
      z=x-y;
      ${code}
      print bits(x,1); print bits(y); print bits(z,1); 0;
    }`
  }
  let checks=0
  for(const [fixed,checked,alt] of [[true,false,false],[false,true,false],[false,false,false],[true,false,true],[false,true,true]]) {
    const pick=k=>"{"+cases.map((c,i)=>"sel=="+i+"=>f64.fromBits("+c[k]+");").join("")+"1.0;}"
    const src=`buffer target[48]:f64;
      ${func(fixed,checked,alt)}
      main={
        n=read;base=read;sel=read;
        index={base==255=>0xffffffff;base;};
        x=${pick(0)};y=${pick(1)};
        each i<target.size {target[i]->-21.75;}
        put(edit target[2..n+2],index,x,y,sel&1) catch err=>err;
      }`
    const dev=machine("macos-arm64",Buffer.from(directCompile(src,"macos-arm64",{release:false})))
    const requests=[]
    for(const base of fixed?[3]:[0,1,3,9,255])for(let sel=0;sel<cases.length;sel++)
      for(const n of [0,1,2,3,4,5,6,7,8,10,12,13,15,16,17,18,19,20,21,22,23,25,29,46]){
        const data=Buffer.of(n,base,sel)
        const ref=dev(data,{bufferBytes:48*8})
        assert.equal(ref.status,n<base+terms.length?71:0)
        requests.push({data,ref})
      }
    for(const target of all.filter(t=>t.endsWith("arm64"))) {
      const opts={release:true}
      const image=Buffer.from(directCompile(src,target,opts))
      if(seedCompile)assert(image.equals(Buffer.from(seedCompile(src,target,opts))),target+" expression stores seed")
      if(!alt)assert(image.includes(Buffer.from("408000fc","hex")),target+" missing second computed store")
      const run=machine(target,image)
      for(const {data,ref} of requests) {
        const got=run(data,{bufferBytes:48*8})
        const label=[target,fixed,checked,alt,data.toString("hex")].join(" ")
        assert.equal(got.status,ref.status,label)
        assert.deepEqual(got.stdout,ref.stdout,label)
        assert.deepEqual(got.buffers,ref.buffers,label)
        checks++
      }
    }
  }
  console.log("ok ",checks,"checked f64 output groups, raw copies, branch joins and interrupted stores")
}

// Three, five and larger word pitches are not shifts. Include
// offsets for which index*pitch or its byte address would wrap.
function verifyRecordPitches({all,directCompile,seedCompile}) {
  let total=0
  for(const width of [4,8])for(const reversed of [false,true]){
    const kind=width===8?"f64":"u32"
    const strides=[1,2,3,5,7,8,13,16,17,32,173,256,32768,65535,65536]
    const funcs=strides.map((step,i)=>{
      const term=reversed?step+"*k":"k*"+step
      const fields=Array.from({length:[2,3,4,5,8][i%5]},(_,j)=>"x"+j)
      const reads=fields.map((x,j)=>x+"=v["+term+(j?"+"+j:"")+"];").join("")
      const show=fields.map(x=>width===8?"print bits("+x+");print bits("+x+",1);":"print "+x+";").join("")
      return "f"+i+"(v:["+kind+"],k)={"+reads+show+"0;}"
    })
    const src=`buffer buf[271]:${kind};
      ${funcs.join("\n")}
      main={
        mode=read; n=read;
        k=read+%(read<<8)+%(read<<16)+%(read<<24);
        each j<buf.size {buf[j]->${width===8?"f64.fromBits(j*%81307,j*%313798711)":"j*%3177779+%531"};}
        write 33;
        ${strides.map((_,i)=>"mode=="+i+"=>f"+i+"(buf[1..n+1],k);").join("\n")}
        64;
      }`
    const dev=machine("macos-arm64",Buffer.from(directCompile(src,"macos-arm64",{release:false})))
    const requests=[]
    for(const [i,p] of strides.entries())for(const k of new Set([0,1,2,7,37,0xffffffff,
        Math.ceil(2**32/(width*p))>>>0,Math.ceil(2**32/p)>>>0,Math.floor(0xffffffff/p)])){
      for(const n of new Set([0,1,2,5,16,255,...[-1,0,1].map(d=>Math.min(255,k*p+[2,3,4,5,8][i%5]+d))])){
        const packet=Buffer.alloc(6);packet[0]=i;packet[1]=n;packet.writeUInt32LE(k,2)
        const ref=dev(packet)
        assert.equal(ref.status,k*p+[2,3,4,5,8][i%5]>n?71:0)
        requests.push({packet,ref})
      }
    }
    for(const tag of all.filter(t=>t.endsWith("arm64"))) {
      const options={release:true}
      const img=Buffer.from(directCompile(src,tag,options))
      if(seedCompile)assert(img.equals(Buffer.from(seedCompile(src,tag,options))),tag+" record pitch bootstrap")
      assert(img.includes(Buffer.from("637ca09b7f4021eb","hex")),tag+" missing wide pitch comparison")
      const run=machine(tag,img)
      for(const {packet,ref} of requests){
        const got=run(packet)
        const label=[tag,kind,reversed,packet.toString("hex")].join(" ")
        assert.equal(got.status,ref.status,label)
        assert.deepEqual(got.stdout,ref.stdout,label)
        total++
      }
    }
  }
  console.log("ok ",total,"record pitches in both product orders, full-width bounds and interrupted reads")
}
