// The same laws, expressed with one explicitly directed equation at a time.
// Both versions preserve the order of arithmetic failures.
import {strict as assert} from "node:assert"

export function separateEquations(source) {
  const expanded=source
    .replace("keep start -> at, frames -> ?, free -> ?;",
      "keep (start -> at) + (frames -> ?) * ticks else fail 51; keep free -> ?;")
    .replace("keep frames -> n, start -> ?, free -> ?;",
      "keep frames -> n, free -> ?; keep start -> ?;")
    .replace("keep free -> n, frames -> ?, start -> ?;",
      "keep (free -> n) + (frames -> ?) * stride else fail 52; keep start -> ?;")
  assert.equal(expanded.match(/keep /g).length,8)
  return expanded
}

// Reverse declaration order forces the compiler to return to an earlier
// equation after satisfying its dependency. Stretch to 127 live slots.
function chain(width) {
  const names=Array.from({length:width},(_,i)=>"f"+i)
  const equations=names.slice(1).map((name,i)=>
    "keep f"+i+"+"+name+" else fail "+(11+i)+";").reverse()
  return "object Chain("+names+"){edit{"+equations.join("")+"}"+
    "last()="+names.at(-1)+";step(n)?->{keep "+names.slice(1).reverse().map(n=>n+"->?")+
    ",f0->n;}}main=Chain("+names.map(()=>10)+").step(11)?.last();"
}

function trial(laws, action, args="1,4,5,9", call="3") {
  return "object Link(a,b,c,d){edit{"+laws+"}score()=1000*a+100*b+10*c+d;"+
    "move(n)?->{"+action+"}}main=Link("+args+").move("+call+")?.score();"
}
const sum="keep a+b else fail 41;"
const follow="keep b+c else fail 42;"
const tail="keep c+d else fail 43;"
const step="keep a->n,b->?,c->?;"
const three="keep d->?,c->?,a->n,b->?;"

export function validEquations() {
  const entries=[
    [trial(sum+follow,step),3279],
    [trial(follow+sum,step),3279],
    [trial(follow+sum,step.replace("b->?,c->?","c->?,b->?")),3279],
    [trial(follow+sum,step.replace("n,","n+1,")),4189],
    [trial(sum+follow,"a->n; keep b->?,c->?;"),3279],
    [trial(sum+follow,"when n>1{"+step+"}"),3279],
    [trial(sum+follow,"when n>4{"+step+"}"),1459],
    [trial(sum+follow,step+step),3279],
    [trial(sum+follow,step+"b->0;"),41],
    [trial(sum+follow,step+"c->0;"),42],
    [trial(sum+follow,step+"d->a+b;"),3275],
    [trial(sum+follow+"c>6=>fail 45;",step),45],
    [trial("a<before(a)=>fail 46;"+follow+sum,step,"1,4,5,9","0"),46],
    [trial(sum+follow+tail.replace('c+d','a+d'),step),43],
    [trial(tail+follow+sum,three),3277],
    [trial(follow+tail+sum,three),3277],
    [trial(sum+tail,"keep d->?,a->c,c->a,b->?;","1,4,5,3"),5017],
    [trial(sum+tail,"keep d->?,a->n,c->n,b->?;","1,4,1,1","7"),41],
    [trial(tail+sum,"keep d->?,a->n,c->n,b->?;","1,4,1,1","7"),43],
    [trial(sum+follow,step,"1,4,5,9","8"),41],
    [trial(sum+follow,step,"4,1,1,2","0"),42],
    [trial(sum+follow,step,"0xffff_ffff,1,1,2","1"),41],
    [trial(sum+follow,step,"1,4,0xffff_ffff,2","1"),42],
    [trial(sum+"keep c-b else fail 42;",step,"1,1,0xffff_ffff,2","0"),42],
    [trial(sum+follow,step.replace("n,","n-9,")),41],
    [trial(sum+follow,step.replace(";"," else fail 61;"),"4,1,1,2","0"),61],
    [trial(sum+follow,step.replace(";"," else fail 61;")),3279],
    [trial(sum.replace("41;","a+1;")+follow,step.replace(";"," else fail 62;"),"1,4,5,9","7"),62],
    [trial(sum.replace("41;","a+1;")+follow,step.replace(";"," else fail 62;")),3279],
    [trial(sum+"keep b+b+c else fail 42;",step),3299],
    [trial("keep a-b else fail 41;keep c-b else fail 42;",step,"5,2,8,9","6"),6399],
    [trial("keep a^b else fail 41;keep c^b else fail 42;",step),3679],
    ["rule scale(k,x)=x*k;"+trial("keep scale(a,b) else fail 41;"+follow,step,"6,2,7,9","3"),3459],
    [trial("keep b*a else fail 41;"+follow,step,"6,2,7,9","5"),41],
    [trial("keep b*a else fail 41;"+follow,step,"0,2,7,9","0"),41],
    [trial(sum+"keep b*c else fail 42;",step,"2,4,6,9","3"),3389],
    [trial(sum+"keep b*c else fail 42;",step,"2,4,6,9","6"),42],
    [trial(sum+"keep b-c else fail 42;",step,"2,4,3,9","0"),659],
    ["object Piece(n){width()=n*2;set(v)->{n->v;}}"+
      "object Bundle(p:Piece,x,y){edit{keep x+y else fail 1;keep p.width()+x else fail 2;}"+
      "set(v)?->{edit p.set(v);keep x->?,y->?;}get()=x*10+y;}"+
      "main=Bundle(Piece(2),6,1).set(3)?.get();",43],
    ["object Flat(n){size()=n;}object Pair(n){size()=n*2;}role Part=Flat|Pair;"+
      "object Depot(p:Part,x,y,z){edit{keep x+y else fail 1;keep p.size()+y+z else fail 2;}"+
      "set(v)?->{keep x->v,y->?,z->?;}get()=10*y+z;}"+
      "main=Depot(Part(Pair(3)),1,5,4).set(3)?.get();",36]
  ]
  for(const n of [3,4,8,16,30,31,32]) entries.push([chain(n),n%2?11:9])
  return entries
}

export function invalidEquations() {
  return [
    trial(sum,step),trial(sum+follow+follow,step),
    trial(sum+"keep a+b+c else fail 42;"+follow,step),
    trial(follow+"keep b*c else fail 42;",step),
    trial(follow+"keep a+b*c else fail 42;",step),
    trial("keep a+b+b else fail 41;"+follow,step),
    trial(sum+follow,"keep a->n,b->?,b->?,c->?;"),
    trial(sum+follow,"keep a->n,b->?,c->?,c->1;"),
    trial(sum+follow,"keep a->n,b->?,c->?,d->n;"),
    trial(sum+follow,"keep a->n,b->?,c->?,n->?;"),
    trial(sum+follow,step.replace("?;","?+1;")),
    trial(sum+follow,step.replace("?;","? else fail 0;")),
    trial(sum.replace("41;","a+1;")+follow,step),
    trial("c<1=>fail 3;",step),
    trial(sum+follow,"keep a->n,b->?,d->?;"),
    trial(sum+follow+tail,"keep a->?,b->?,c->?,d->?;"),
    trial(sum+follow,step.replace("n,","read,")),
    trial(sum+follow,step.replace("n,","1/2,")),
    trial(sum+follow,step.replace("n,","true,")),
    chain(33)
  ]
}

// Enumerate the legal frame counts independently of the inverse lowering.
// Compare not only the accepted value, but all three fields after each edit.
export function historyOfReels(text, repeats=4) {
  const model=text.slice(0,text.indexOf("main noalloc"))
  const code=model+
    "main noalloc={n=read;c:=Reel(read,read,read,read,read);"+
    "each i<n{op=read;a=read;b=read;status={"+
      "op==0=>{edit c.trim(a) catch e=>e;0;}"+
      "op==1=>{edit c.resize(a) catch e=>e;0;}"+
      "op==2=>{edit c.reserve(a) catch e=>e;0;}"+
      "op==3=>{edit c.trim(a).reserve(b) catch e=>e;0;}"+
      "edit c.reserve(a).trim(b) catch e=>e;0;};"+
      "write status;write c.first();write c.count();write c.available();}0;}"
  const starts=[[100,15,4,3,15],[14,11,3,6,180],[18,3,0,5,17],[12,9,7,0,14]]
  const cases=[],observed=new Set()
  let seed=0x12ef
  function pick(n) {seed=(Math.imul(seed,1664525)+1013904223)>>>0;return (seed>>>8)%n}
  for(let row=0;row<repeats;row++) {
    const initial=starts[row%starts.length]
    const [start,count,ticks,stride,free]=initial
    const input=[255,...initial],out=[]
    const finish=start+count*ticks,capacity=free+count*stride
    const states=Array.from({length:256},(_,f)=>[finish-f*ticks,f,capacity-f*stride])
    function attempt(op,amount) {
      const matches=states.filter(s=>s[op]===amount)
      if(matches.length!==1) return {error:op===0?51:52}
      const [candidate]=matches
      if(candidate[2]<0) return {error:52}
      if(candidate[0]<0) return {error:51}
      return {error:0,candidate}
    }
    const legal=states.filter(s=>s[0]>=0&&s[2]>=0)
    function request(op) {return pick(2)?pick(256):legal[pick(legal.length)][op]}
    let current=[start,count,free]
    for(let i=0;i<255;i++) {
      const op=pick(5),first=op===3?0:op===4?2:op,second=op===3?2:0
      const a=request(first),b=request(second)
      input.push(op,a,b)
      let result=attempt(first,a)
      if(op>=3&&!result.error) {
        result=attempt(second,b)
        if(result.error)observed.add("rollback"+op)
      }
      observed.add(op+"/"+result.error)
      if(!result.error)current=result.candidate
      out.push(result.error,...current)
    }
    cases.push([Buffer.from(input),0,Buffer.from(out)])
  }
  for(const op of [0,1,2,3,4])for(const status of [0,51,52])assert(observed.has(op+"/"+status))
  assert(observed.has("rollback3")&&observed.has("rollback4"))
  return {code,cases}
}
