// Whole-record transfers share W3..W8 with the expression stack.
// Check both sides of that window, earlier call arguments, unaligned
// records and nested calls whose saved local registers must not alias.
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

export function verifyArmRows({all,directCompile,seedCompile,execute}) {
  verifyIndexedWords({all,directCompile,seedCompile})
  verifyProbe({all,directCompile,seedCompile,execute})
  verifyRowTests({all,directCompile,seedCompile,execute})
  let checked=0
  function check(src,samples) {
    const reference=directCompile(src,"wasm32",{release:false})
    for(const [input,status,text] of samples) {
      if(status)assert.throws(()=>execute(reference,input),WebAssembly.RuntimeError)
      else assert.deepEqual(execute(reference,input),[0,Buffer.from(text)],src)
    }
    for(const target of all.filter(t=>t.endsWith("arm64")))for(const release of [false,true]) {
      const image=Buffer.from(directCompile(src,target,{release}))
      assert.deepEqual(image,Buffer.from(seedCompile(src,target,{release})),target)
      const run=machine(target,image)
      for(const [input,status,text] of samples) {
        const result=run(input)
        assert.equal(result.status,status,src+" "+input)
        assert.equal(result.stdout.toString(),text,src+" "+input)
        ++checked
      }
    }
  }
  for(let width=1;width<=8;width++)for(const prefix of [0,1,3]) {
    const fields=Array.from({length:width},(_,i)=>"n"+i)
    const prior=Array.from({length:prefix},(_,i)=>"p"+i)
    const values=fields.map((_,i)=>"x+%"+i*37)
    const terms=fields.map((key,i)=>"row."+key+"*%"+(i+1))
    const src=`record Sample(${fields}); buffer pad[3]; buffer cells[4]:Sample;
      apply(${prior.map(a=>a+",").join("")}row:Sample,t)=${[...prior,...terms,"t"].join("+%")};
      main={
        x=read; a=read; b=read;
        cells[a]->Sample(${values});
        print apply(${prior.map((_,i)=>"x+%"+(7*i)+",").join("")}cells[b],19);
        0;
      }`
    const cases=[]
    for(const x of [0,1,128,255])for(const [a,b] of [[0,0],[0,1],[3,3],[3,1],[4,1],[1,4],[255,255]]) {
      const priorSum=prefix*x+7*prefix*(prefix-1)/2
      const sum=fields.reduce((r,_,i)=>r+(x+37*i)*(i+1),0)
      const trap=a>=4||b>=4
      cases.push([Buffer.of(x,a,b),trap?71:0,trap?"":(priorSum+(a===b?sum:0)+19)+"\n"])
    }
    check(src,cases)
  }
  for(let n=4;n<=9;n++) {
    const locals=Array.from({length:n},(_,i)=>"v"+i)
    const values=locals.map((v,i)=>v+"=x+%"+(i*23)+";").join("")
    const sum=locals.join("+%")
    const src=`nest(x,k)?={
      ${values}
      k==0=>{x==255=>fail 87;${sum};}
      nest(x+%1,k-1)?+%${sum};
    }
    main={x=read;k=read;print nest(x,k) catch reason=>reason;0;}`
    const cases=[]
    for(const x of [0,1,47,249,254,255])for(const k of [0,1,6,9]){
      const value=(k+1)*(n*x+23*n*(n-1)/2)+n*k*(k+1)/2
      cases.push([Buffer.of(x,k),0,(x+k===255?87:value)+"\n"])
    }
    check(src,cases)
  }
  // One traversal can append values affine in its counter. A field
  // may share an invariant with the others or refer to one local.
  // Vary the length, the start (including reversed ranges), the
  // old size and the available capacity, and verify the whole list.
  for(const width of [0,1,2,3,4,5,6,7])for(const fixed of [false,true]){
    const fields=Array.from({length:width},(_,i)=>"n"+i)
    const declaration=width<2?"":"record Item("+fields+");"
    const kind=width===0?"":width===1?":u32":":Item"
    const values=["z","x-%i","z+%1","0","(i<<2)-%65537","i*%4095","7"]
    const payload=width<2?"z":"Item("+values.slice(0,width)+")"
    const inspect=width<2?"print xs[j];":fields.map(k=>"print xs[j]."+k+";").join("")
    const src=`${declaration}
      buffer pad[3]; list xs${fixed?"[12]":""}${kind}; buffer fence[9]; list others:u32;
      push(first,count,x) = {
        each i in first..count {
          z=x+%3*%i;
          xs[] -> ${payload};
        }
        xs.size;
      }
      main={
        start=read; n=read; x=read;
        others[]->1000; fence[0]->143;
        do push(0,1,19);
        print push(start,n,x);
        each j < xs.size { ${inspect} }
        print others[0]; print fence[0];
        0;
      }`
    const image=Buffer.from(directCompile(src,"linux-arm64",{release:true}))
    assert.equal(image.includes(Buffer.from("cf918f1a","hex")),width<=6,"affine append "+width)
    const cases=[]
    for(const x of [0,41,255])for(const start of [0,3,130])for(const n of [0,1,3,10,11,12,15,144]){
      const ok=!fixed||n-start<=11
      const reply=ok?[1+Math.max(n-start,0)]:[]
      function row(i,x){
        const z=x+3*i
        if(width<2)reply.push(width===0?z&255:z)
        else reply.push(...[z,(x-i)>>>0,z+1,0,((i<<2)-65537)>>>0,i*4095,7].slice(0,width))
      }
      if(ok){
        row(0,19)
        for(let i=start;i<n;i++)row(i,x)
        reply.push(1000,143,"")
      }
      cases.push([Buffer.of(start,n,x),ok?0:71,reply.join("\n")])
    }
    check(src,cases)
  }
  // Constants on either side of a multiply, a very large initial
  // counter, and wrap in both the payload and its per-step delta.
  for(const term of ["x+%i","1-%i*%2","n+%(i<<3)","(i+%2)*%5","(i<<15)*%131072","x","0","0xffffffff"]){
    const src=`list out[32]:u32;
      emit(x,n)={each i in 0xfffffff0..n {out[]->${term};} out.size;}
      main={x=read; n=0xfffffff0+read; count=emit(x,n);
        each i<count{print out[i];}0;}`
    const ref=directCompile(src,"wasm32",{release:false})
    const cases=[]
    for(let i=0;i<16;i++){
      const data=Buffer.of(91*i,i)
      cases.push([data,0,execute(ref,data)[1].toString()])
    }
    check(src,cases)
  }
  for(const term of ["i*%i","i+1","i*%x","i<<x","i*%4096","i^x","xs.size","f(i)","read"]){
    const src=`list xs[19]:u32;
      f(i)={write i;i;} main={x=read;n=read; each i<n {xs[]->${term};}
        each i<n {print xs[i];} 0;}`
    const image=Buffer.from(directCompile(src,"linux-arm64",{release:true}))
    assert(!image.includes(Buffer.from("cf918f1a","hex")),"non-affine "+term)
    const reference=directCompile(src,"wasm32",{release:false})
    const cases=[0,1,7].map(n=>{
      const b=Buffer.of(3,n,11,22,33,44,55,66,77)
      return [b,0,execute(reference,b)[1].toString()]
    })
    check(src,cases)
  }
  // Gather arbitrary fields using other fields as indices. Compare
  // to the unoptimized Wasm engine, including the last record, a
  // reduced live size, non-zero offsets, and wrapped outer indices.
  for(const width of [1,2,3,4,5,6,7])for(const fixed of [false,true]){
    const fields=Array.from({length:width},(_,i)=>"n"+i)
    const values=fields.map((_,i)=>"("+[1,3,17,7,5,11,4][i]+"*%i+%"+i+")%23")
    const src=`record Cell(${fields});
      buffer pad[53]; list cells${fixed?"[32]":""}:Cell;
      walk(base,start,end,x)={
        v:=x;
        each i in start..end {
          r=cells[${fixed?"base+%i":"i+%base"}];
          v->(v+%cells[r.n0].${fields.at(-1)})^cells[r.${fields.at(-1)}].n0;
        }
        v;
      }
      main={
        each i<23 {cells[]->Cell(${values});}
        size=read; base=read; start=read; end=read; x=read;
        cells.size->size;
        print walk(base-%1,start,end,x);
        0;
      }`
    const image=Buffer.from(directCompile(src,"linux-arm64",{release:true}))
    assert.equal(image.includes(Buffer.from("681c099b","hex")),width<=6,"gather "+width)
    const reference=directCompile(src,"wasm32",{release:false})
    const cases=[]
    for(const n of [0,1,7,20,22,23])for(const from of [0,1,8,23,255])
      for(const [lo,hi] of [[0,0],[0,12],[1,2],[7,3],[2,21],[1,24],[0,255]]){
        const input=Buffer.of(n,from,lo,hi,n+from)
        try{
          const [status,out]=execute(reference,input)
          cases.push([input,status,out.toString()])
        }catch(e){
          if(!(e instanceof WebAssembly.RuntimeError))throw e
          cases.push([input,71,""])
        }
      }
    check(src,cases)
  }
  for(const op of ["+%","-%","*%","|","^","&","<<",">>"]){
    const src=`record Link(a,b,c); list items[16]:Link;
      main={each j<16 {items[]->Link(j,(15-%j),j*%17);}
        x:=read;n=read;
        each i<n {item=items[i];x->x${op}items[item.b].c;}
        print x;0;}`
    const reference=directCompile(src,"wasm32",{release:false})
    const cases=Array.from({length:17},(_,n)=>{
      const data=Buffer.of(n*91,n)
      return [data,0,execute(reference,data)[1].toString()]
    })
    check(src,cases)
    for(const variant of [src.replace("item=items[i]","item=items[0]"),
       src.replace("item=items[i]","write i;item=items[i]"),
       src.replace("items[item.b]","items[item.b+%1]")]){
      const image=Buffer.from(directCompile(variant,"linux-arm64",{release:true}))
      assert(!image.includes(Buffer.from("681c099b","hex")),variant)
      const ref=directCompile(variant,"wasm32",{release:false})
      const input=Buffer.of(75,9)
      if(variant.includes("item.b+%1"))check(variant,[[input,71,""]])
      else check(variant,[[input,0,execute(ref,input)[1].toString()]])
    }
  }
  const follow=`record Entry(a,b,c); list nodes[1024]:Entry;
    main={ n=read; each i<n {nodes[]->Entry(i,i,0);}
      v:=0; each i<n {r=nodes[i];v->v+%nodes[r.a].a+%nodes[r.b].a;}
      print v;0;}`
  for(const t of all.filter(t=>t.endsWith("arm64"))){
    const image=Buffer.from(directCompile(follow,t,{release:true}))
    const {status,steps,stdout,profile:p}=machine(t,image)(Buffer.of(255),{profile:true})
    assert.equal(status,0,t)
    assert.equal(stdout.toString(),"64770\n")
    assert(steps<6050 && p.stackStore+p.stackLoad<=384,t+" loop overhead "+steps+" "+(p.stackStore+p.stackLoad))
  }
  // Fixed and growable lists may have different distances from header
  // to data. Check every stored field and the failure arm on a full list.
  for(const width of [0,1,2,3,4,5,6,7])for(const fixed of [false,true]){
    const fields=Array.from({length:width},(_,i)=>"n"+i)
    const declaration=width<2?"":"record Item("+fields+");"
    const kind=width===0?"":width===1?":u32":":Item"
    const values=["i","x","0","65536","1","0xffffffff","y"]
    const payload=width<2?"x":"Item("+values.slice(0,width)+")"
    const inspect=width<2?"print xs[j];":fields.map(k=>"print xs[j]."+k+";").join("")
    const src=`${declaration}
      buffer pad[3]; list xs${fixed?"[5]":""}${kind}; buffer fence[9]; list others:u32;
      push(count,x,y) = {
        each i < count { xs[] -> ${payload} else 99; }
        xs.size;
      }
      main={
        n=read;x=read;
        others[]->1000; fence[0]->143;
        print push(n,x,x+%9);
        each j < xs.size { ${inspect} }
        print others[0]; print fence[0];
        0;
      }`
    const cases=[]
    for(const x of [0,42,255])for(const n of [0,1,3,5,6,9]){
      const count=fixed?Math.min(n,5):n
      const reply=[n===count?n:99]
      for(let i=0;i<count;i++){
        const row=[i,x,0,65536,1,0xffffffff,x+9]
        if(width<2)reply.push(x)
        else reply.push(...row.slice(0,width))
      }
      cases.push([Buffer.of(n,x),0,[...reply,1000,143,""].join("\n")])
    }
    check(src,cases)
  }
  // A physical slot may still hold bytes after a shrink. A subsequent
  // read must trap on the live length, including a single-field projection.
  for(const width of [0,1,2,3,4,5,6,7])for(const fixed of [false,true]){
    const fields=Array.from({length:width},(_,i)=>"n"+i)
    const type=width<2?"":"record R("+fields+");"
    const kind=width===0?"":width===1?":u32":":R"
    const values=fields.map((_,i)=>"x+%"+(i*983))
    const item=width<2?"x":"R("+values+")"
    const show=width<2?"print xs[idx];":
      "print xs[idx].n"+(width-1)+"; v=xs[idx];"+fields.map(k=>"print v."+k+";").join("")
    const src=`${type}
      buffer p[11]; list xs${fixed?"[9]":""}${kind}; buffer q[100];
      main={
        each x < 5 { xs[] -> ${item}; }
        left=read;xs.size->left;idx=read;
        ${show}
        0;
      }`
    const inputs=[]
    for(const left of [0,1,3,5,6])for(const idx of [0,1,2,4,5,8,255]){
      const trap=left>5||idx>=left
      const values=fields.map((_,i)=>idx+983*i)
      const out=width<2?[idx]:[values.at(-1),...values]
      inputs.push([Buffer.of(left,idx),trap?71:0,trap?"":out.join("\n")+"\n"])
    }
    check(src,inputs)
  }
  // Side effects happen once per stored element. A rejected append
  // evaluates neither the nested call nor the trapping expression.
  for(const payload of ["trace(x)","x","9/(x+1)"]){
    const src=`record Row(a,b); list xs[1]:Row;
      trace(x)={write 'x';x;}
      push(x)={xs[]->Row(${payload},x) else 81; xs.size;}
      main={x=read; print push(x); print push(0xffffffff); print xs[0].a; 0;}`
    check(src,[0,3,255].map(x=>[Buffer.of(x),0,(payload==="trace(x)"?"x":"")+
      "1\n81\n"+(payload==="9/(x+1)"?Math.floor(9/(x+1)):x)+"\n"]))
  }
  check("list v[1]:u32;main={v[]->1;print v[0];v[]->2;0;}",[[Buffer.of(0),71,"1\n"]])
  // A merged guard may skip a whole conjunction, including a trap.
  // Distinguish the two fields and exercise both directions of a branch.
  for(const op of ["==","!=","<",">","<=",">="]) {
    const src=`record Entry(key,count); buffer pad[3]; buffer cells[2]:Entry;
      find(i,lo,hi)={
        cell=cells[i];
        cell.count ${op} 16 or cell.key==lo and (cell.count >> 4)==hi => cell.key+%hi;
        cell.count;
      }
      main={i=read;count=read;lo=read;hi=read;cells[1]->Entry(73,count);print find(i,lo,hi);0;}`
    const inputs=[]
    for(const i of [0,1,2])for(const count of [0,15,16,95,255])for(const lo of [0,73,75])for(const hi of [0,1,5,15]){
      const c=i?count:0,key=i?73:0
      const first={"==":c===16,"!=":c!==16,"<":c<16,">":c>16,"<=":c<=16,">=":c>=16}[op]
      const value=first||key===lo&&(c>>4)===hi?key+hi:c
      inputs.push([Buffer.of(i,count,lo,hi),i>1?71:0,i>1?"":value+"\n"])
    }
    check(src,inputs)
  }
  for(const w of [2,3,4,5,6,7,8]){
    const fields=Array.from({length:w},(_,i)=>"n"+i)
    const terms=fields.map((field,i)=>"r."+field+"*%"+(i+1))
    const unit=`record R(${fields});buffer pad[1];buffer data[2]:R;
      sum(i)={r=data[i];${terms.join("+%")};}
      main={x=read;data[1]->R(${fields.map((_,i)=>"x+%"+i*37)});print sum(read);0;}`
    check(unit,[0,127,255].flatMap(x=>[0,1,2].map(i=>[
      Buffer.of(x,i),i===2?71:0,i===2?"":(i*fields.reduce((a,_,j)=>a+(x+j*37)*(j+1),0))+"\n"])))
  }
  check(`buffer p[1];
    probe(x)={write 'b';x==2;}
    tail(i)={write 'c';p[i]==0;}
    f(x,i)={x==0 or probe(x) and tail(i)=>11;22;}
    main={x=read;i=read;print f(x,i);0;}`,[
    [Buffer.of(0,1),0,"11\n"],[Buffer.of(1,1),0,"b22\n"],
    [Buffer.of(2,0),0,"bc11\n"],[Buffer.of(2,1),71,"bc"]])
  // The loop reads complete pairs. No spill is needed after the input byte.
  const lookup=`record Cell(key,count);buffer v[32]:Cell;
 slot(lo,hi) [pos=lo & 31]={
   c=v[pos];c.count==0 or c.key==lo and (c.count>>4)==hi=>pos;
   next (pos+%1)&31;
 }
 main={x=read;v[2]->Cell(2,16);v[3]->Cell(35,32);slot(x,1);}`
  const sample=machine("linux-arm64",Buffer.from(directCompile(lookup,"linux-arm64",{release:true})))
  for(const [key,pos] of [[2,2],[3,4],[34,4]]){
    const {status,steps,profile:p}=sample(Buffer.of(key),{profile:true})
    assert.equal(status,pos)
    assert(steps<=60, "compound lookup "+steps)
    assert(p.peak<=16 && p.stackLoad+p.stackStore<=2, "spilled record")
  }
  // Check every byte of the destination, both neighbours and a
  // shortened list. Empty reversed ranges must not access memory.
  for(const width of [0,1,2,3,4,8]) for(const list of [false,true]){
    const fields=Array.from({length:width},(_,j)=>"f"+j)
    const kind=width<2?"":"record Cells("+fields+");"
    const type=width===0?"":width===1?":u32":":Cells"
    const storage=list?"list items[196]":"buffer items[137]"
    const item=val=>width<2?val:"Cells("+fields.map((_,j)=>val==="0"?"0":val+"+"+j)+")"
    const show=width<2?"write items[j];":"v=items[j];"+fields.map(f=>"write v."+f+";").join("")
    const program=`${kind}buffer l[3]; ${storage}${type}; buffer r[2];
      main={
        l[2]->191;r[0]->197;
        each j < 137 {items[${list?"":"j"}]->${item("j+1")};}
        ${list?"each j < 4 {items[]->"+item("155")+";} items.size->137;":""}
        start=read;limit=read;write l[2];
        each i in start..limit {items[i]->${item("0")};}
        write l[2];each j < 137 {${show}} write r[0];0;
      }`
    const data=[]
    for(const start of [0,1,7,66,131,137,149,255]) for(const length of [-3,0,1,7,8,16,31,32,63,64,65,128,137,138]){
      const end=Math.min(255,Math.max(0,start+length))
      const trap=end>start&&end>137
      const bytes=[191,191]
      for(let j=0;j<137;j++)for(let k=0;k<Math.max(1,width);k++)
        bytes.push(j>=start&&j<end?0:j+1+k)
      bytes.push(197)
      data.push([Buffer.of(start,end),trap?71:0,Buffer.from(trap?[191]:bytes)])
    }
    const web=directCompile(program,"wasm32",{release:false})
    for(const [input,status,bytes] of data) {
      if(status)assert.throws(()=>execute(web,input),WebAssembly.RuntimeError)
      else assert.deepEqual(execute(web,input),[0,bytes])
    }
    for(const target of all.filter(t=>t!=="wasm32")) {
      const image=Buffer.from(directCompile(program,target,{release:true}))
      assert.deepEqual(image,Buffer.from(seedCompile(program,target,{release:true})))
      const run=machine(target,image)
      const scalar=machine(target,Buffer.from(directCompile(program,target,{release:false})))
      // A late fault must leave every completed element cleared. Compare
      // raw bytes, including the unaligned start, list header and sentinels.
      const options={bufferBytes:32+(list?196:137)*Math.max(1,width*4)}
      for(const [input,status,bytes] of data){
        const result=run(input,options)
        if(status){
          const before=scalar(input,options)
          assert.equal(before.status,71)
          assert.equal(result.buffers.length,options.bufferBytes)
          assert.deepEqual(result.buffers,before.buffers,target+" "+program+" "+input.join(","))
        }
        assert.equal(result.status,status,program+" "+input.join(","))
        assert.deepEqual(result.stdout,bytes,program+" "+input.join(","))
        ++checked
      }
    }
  }
  check("record Pair(a,b);buffer data[64]:Pair;main={data[1]->Pair(17,93);"+
      "each i < 64 {data[i].a->0;}print data[1].b;0;}",[[Buffer.of(0),0,"93\n"]])
  check("buffer data[129];main={each i < 129 {data[i]->1;}print data[64];0;}",[[Buffer.of(0),0,"1\n"]])
  const clear=`record R(x,y); buffer a[4096]:u32; list b:R; buffer c[256]; buffer d[256]:R;
    main={n=read;each j < n {b[] -> R(j,j);}each i < 4096 {a[i]->0;}each i < n {b[i]->R(0,0);}each i < n {c[i]->0;}each i < n {d[i]->R(0,0);}print a[read];print b[read].y;print c[read];print d[read].x;0;}`
  for(const target of all.filter(t=>t!=="wasm32")){
    const image=Buffer.from(directCompile(clear,target,{release:true}))
    assert.deepEqual(image,Buffer.from(seedCompile(clear,target,{release:true})))
    const {status,steps,stdout}=machine(target,image)(Buffer.of(129,0,128,128,128))
    assert.equal(status,0)
    assert.equal(stdout.toString(),"0\n0\n0\n0\n")
    assert(steps<6000,target+" clear loop "+steps)
  }
  console.log("ok ",checked,"record transfers, list appends, gathers, clear ranges and recursively saved locals, 1 to 8 fields")
}

function verifyRowTests({all,directCompile,seedCompile,execute}) {
  const arithmetic=[
    ["*%",(x,y)=>Math.imul(x,y)>>>0],["+%",(x,y)=>(x+y)>>>0],
    ["-%",(x,y)=>(x-y)>>>0],["&",(x,y)=>(x&y)>>>0],
    ["|",(x,y)=>(x|y)>>>0],["^",(x,y)=>(x^y)>>>0]
  ]
  const comparisons=[
    ["==",(x,y)=>x===y],["!=",(x,y)=>x!==y],
    ["<",(x,y)=>x<y],["<=",(x,y)=>x<=y],
    [">",(x,y)=>x>y],[">=",(x,y)=>x>=y]
  ]
  let tested=0,covered=0,exhausted=0,nestedRuns=0
  for(const [index,[op,math]] of arithmetic.entries())
  for(const [j,[cmp,pred]] of comparisons.entries())
  for(const head of [0,1]){
    const n=4*(1+((index+j+head)%4)),start=(index+j)%2
    const ids=Array.from({length:n},(_,i)=>i)
    const fields=[...head?["gate"]:[],...ids.map(i=>"a"+i),...ids.map(i=>"b"+i)]
    const [test,gate]=comparisons[(j+3)%6]
    const arms=ids.map(i=>"(x"+op+"r.a"+i+")"+cmp+"r.b"+i+"=>70000;").join("")
    const src="record Row("+fields.join(",")+");buffer pad[3];buffer rows[3]:Row;"+
      "check(x) [i="+start+"]={r=rows[i];"+(head?"r.gate"+test+"x=>90001;":"")+arms+"next i+%1;}"+
      "main={each j < 3 {rows[j] -> Row("+fields.map(()=>"read*%16843009").join(",")+");}"+
      "print check(read*%16843009);0;}"
    const cases=[]
    for(let k=0;k<=n+2;k++){
      // Generate a last-row match in every lane and a no-match path.
      const x=131*16843009,bytes=[]
      let answer=0
      for(let row=0;row<3;row++){
        let chosen=0
        if(head){
          for(let b=0;b<=255;b++)if(gate(b*16843009,x)===(k===n+2)){chosen=b;break}
          bytes.push(chosen)
          if(row>=start&&gate(chosen*16843009,x)&&!answer)answer=90001
        }
        const left=[],right=[]
        for(const i of ids){
          const match=row===2&&k===i||k===n+2
          let l=0,r=0,found=false
          for(const b of [(k*11+row*7+i*59)&255,0,1,127,131,255]){
            const z=math(x,b*16843009)
            for(const t of [0,1,127,131,255]){
              if(pred(z,t*16843009)===match){l=b;r=t;found=true;break}
            }
            if(found)break
          }
          assert(found,op+" "+cmp+" match "+match)
          left.push(l)
          right.push(r)
          if(row>=start&&match&&!answer)answer=70000
        }
        bytes.push(...left,...right)
      }
      if(!answer)++exhausted
      cases.push([Buffer.from([...bytes,131]),answer])
    }
    // Repeat the same call in a register loop. A nonzero start and
    // an unaligned record base exercise both address invariants. Live
    // stack values can precede the argument. Returning 0/1 allows a
    // conditional increment, but a still-observable result must survive.
    const bits=head&&(index+j)%3!==0
    const positive=bits&&j%2===0
    const live=bits&&index%3===1
    const update=live?"v=check(x);sum->sum+%v;keep[k]->v;":bits?"v=check(x);sum->sum+%v;":"w=sum+%check(x);sum->w;"
    const nested=(live?"buffer keep[4]:u32;"+src:src).replace("print check(read*%16843009);",
      "x=read*%16843009;sum:=0xfffffff8;each k < 4 {"+update+"}print sum;"+(live?"print keep[3];":""))
      .replaceAll("=>70000;","=>"+(bits?+!positive:70000)+";")
      .replaceAll("=>90001;","=>"+(bits?+positive:90001)+";")
    const alt=nested.replace("next i+%1;","write 'x';next i+%1;")
    const answerFor=(v)=>bits?(v===90001?+positive:+!positive):v
    for(const t of all.filter(t=>t.endsWith("-arm64"))){
      const image=Buffer.from(directCompile(nested,t,{release:true}))
      assert.deepEqual(image,Buffer.from(seedCompile(nested,t,{release:true})),t)
      // An inline scan compares X9 to its end pointer. A separate
      // leaf counts down W10. With no remaining caller, the latter
      // must disappear entirely.
      function countMasks(data){
        let copies=0,inline=0
        for(let off=0;off+4<=data.length;off+=4){
          const w=data.readUInt32LE(off)
          if((w&0xfffffc1f)!==0x4e040c00)continue
          ++copies
          if(off+8<=data.length && (data.readUInt32LE(off+4)&0xffe0ffff)>>>0===0xeb00013f)++inline
        }
        return {copies,inline}
      }
      const label=[t,"nested comparison",n,head,index,j].join(" ")
      assert.deepEqual(countMasks(image),{copies:1,inline:1},label)
      assert.deepEqual(countMasks(Buffer.from(directCompile(alt,t,{release:true}))),{copies:0,inline:0},label)
      const both=nested.replace("print sum;","print check(x); print sum;")
      const extra=Buffer.from(directCompile(both,t,{release:true}))
      assert.deepEqual(extra,Buffer.from(seedCompile(both,t,{release:true})),label)
      assert.deepEqual(countMasks(extra),{copies:2,inline:1},label)
      const runBoth=machine(t,extra)
      const run=machine(t,image)
      for(const [input,expected] of cases){
        const result=run(input)
        assert.equal(result.status,expected?0:71,t+" "+nested.slice(-184))
        const out=((0xfffffff8+4*answerFor(expected))>>>0)+"\n"+(live?answerFor(expected)+"\n":"")
        assert.equal(result.stdout.toString(),expected?out:"",t)
        const second=runBoth(input)
        assert.equal(second.status,result.status,label)
        assert.equal(second.stdout.toString(),expected?answerFor(expected)+"\n"+out:"",label)
        nestedRuns+=2
      }
    }
    const fallback=src.replace("=>70000;","=>70001;")
    for(const target of all.filter(t=>t.endsWith("-arm64"))){
      const image=Buffer.from(directCompile(src,target,{release:true}))
      const label=[target,n,head,op,cmp].join(" ")
      assert.deepEqual(image,Buffer.from(seedCompile(src,target,{release:true})),label)
      const dup=Buffer.from([0x60,0x0c,0x04,0x4e]) // DUP V0.4S, W3
      assert(image.includes(dup),label+" vectorization")
      assert(!Buffer.from(directCompile(fallback,target,{release:true})).includes(dup),label+" unlike exits")
      const run=machine(target,image)
      for(const [input,expected] of cases){
        const result=run(input)
        assert.equal(result.status,expected?0:71,label)
        assert.equal(result.stdout.toString(),expected?expected+"\n":"",label)
        tested++
      }
    }
    const ref=directCompile(src,"wasm32",{release:false})
    for(const [input,expected] of cases){
      if(expected)assert.deepEqual(execute(ref,input),[0,Buffer.from(expected+"\n")])
      else assert.throws(()=>execute(ref,input),WebAssembly.RuntimeError)
      ++covered
    }
  }
  console.log("ok ",tested,"ARM64 row scans,",covered,"Wasm controls,",exhausted,"exhaustion cases,",nestedRuns,"loop calls")
}

function verifyProbe({all,directCompile,seedCompile,execute}) {
  const pairs=Array.from({length:8},(_,i)=>"print slots["+i+"].key;print slots["+i+"].count;").join("")
  const arithmetic=["*%","+%","-%","&","|","^"]
  let runs=0,optimized=0
  for(const op of arithmetic)for(const edit of [true,false])for(const result of ["j","cell.count"]){
    const set=edit?"slots[j] -> Entry(key,cell.count+%7);":""
    const test="record Entry(key,count);buffer lead[129];buffer slots[8]:Entry;"+
        "probe(key,mask,capacity) [j=(key"+op+"2654435769)&mask]={cell=slots[j];"+
        "cell.count==0 or cell.key==key=>{"+set+result+";}"+
        "j+%1==capacity=>next 0;next j+%1;}"+
        "main={each i<8 {x=read;y=read;slots[i]->Entry(x,0-%y);}"+
        "print probe(read,read,read);"+pairs+"0;}"
    const samples=[]
    for(const key of [0,1,7,37,255])for(const mode of [0,1,2,3,4,5]){
      const data=[]
      // Occupied mismatches with a hole at either end, a direct
      // match, wraparound of the increment, or an invalid address.
      for(let i=0;i<8;i++){
        const hole=mode===0||mode===1&&i===0||mode===2&&i===7
        data.push(mode===3?key:key^128,hole?0:1)
      }
      data.push(key,mode===4?255:7,mode>=4?12:8)
      samples.push(Buffer.from(data))
    }
    const ref=directCompile(test,"wasm32",{release:false})
    const expected=samples.map(input=>{
      try{return execute(ref,input)}
      catch(e){assert(e instanceof WebAssembly.RuntimeError);return [71,Buffer.alloc(0)]}
    })
    for(const target of all.filter(t=>t.endsWith("-arm64"))){
      const image=Buffer.from(directCompile(test,target,{release:true}))
      const label=target+" probe "+[op,edit,result]
      assert.deepEqual(image,Buffer.from(seedCompile(test,target,{release:true})),label)
      const named=Buffer.from([0x86,0x0c,2,0x8b])
      assert(image.includes(named),label)
      const fallback=test.replace("key=>{","key=>{write 11;")
      assert(!Buffer.from(directCompile(fallback,target,{release:true})).includes(named),label+" effects")
      ++optimized
      const run=machine(target,image)
      for(const [i,input] of samples.entries()){
        const actual=run(input)
        assert.deepEqual([actual.status,actual.stdout],expected[i],label+" "+i)
        ++runs
      }
    }
  }
  console.log("ok ",runs,"record probes,",optimized,"fixed-buffer searches and updates")
}

// Checked typed subscripts use UXTW #2 only when the owner begins
// on a word boundary. Exercise distinct failing frames as well as
// multiple returns through the same register restore.
function verifyIndexedWords({all,directCompile,seedCompile}) {
  let count=0
  for(const pad of [1,3,4,16384,65540,65543]){
    const src=`buffer pad[${pad}];buffer data[17]:u32;buffer guard[2];
      put(i,x)={data[i]->x;data[i];}
      get(i)=data[i];
      part(x)=100/(x-%9);
      scale(i,x)={a=get(i);b=100/(x+%1);c=a+%b;d=c^77;e=d+%b;
        x==0=>e;x==1=>get(i+%1);x==2=>d;x==3=>c;part(x);}
      main={n=read;x=read;
        pad[${pad-1}]->97;guard[0]->27;
        print put(n,x|0x80000000);
        print scale(n,x);
        write pad[${pad-1}];write guard[0];0;}`
    for(const target of all.filter(t=>t.endsWith("arm64")))for(const release of [false,true]){
      const image=Buffer.from(directCompile(src,target,{release}))
      assert.deepEqual(image,Buffer.from(seedCompile(src,target,{release})),target)
      const run=machine(target,image)
      if(target==="linux-arm64"){
        let load=0,store=0,trap=0
        for(let i=256;i+4<=image.length;i+=4){
          const word=image.readUInt32LE(i),op=(word&0xffe0fc00)>>>0
          if(op===0xb8605800)++load
          if(op===0xb8205800)++store
          if(word===0x528008e0)++trap
        }
        assert.equal(load>0,pad%4===0)
        assert.equal(store>0,pad%4===0)
        if(release)assert.equal(trap,1)
      }
      for(const i of [0,1,15,16,17,255])for(const x of [0,1,2,3,8,9,10,254,255]){
        const a=x+2**31,b=Math.floor(100/(x+1)),c=a+b,d=(c^77)>>>0
        const status=i>=17||x===1&&i===16?71:x===9?70:0
        const result=x===0?d+b:x===1?0:x===2?d:x===3?c:Math.floor(100/((x-9)>>>0))
        const expected=(i>=17?"":a+"\n")+(status?"":result+"\na\x1b")
        const r=run(Buffer.of(i,x))
        const tag=[target,release,pad,i,x].join(" ")
        assert.equal(r.status,status,tag)
        assert.deepEqual(r.stdout,Buffer.from(expected),tag)
        count++
      }
    }
  }
  console.log("ok ",count,"scaled and unaligned words, multiple frame exits and shared traps")
}
