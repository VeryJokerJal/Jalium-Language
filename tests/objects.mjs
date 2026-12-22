// Objects are implemented by the two real front ends. Compare the
// complete images and run the same cases through both CPU emulators.
import {strict as assert} from "node:assert"
import {existsSync,readFileSync as read} from "node:fs"
import {machine} from "./isa/host.mjs"
import {openNativeSession} from "../tools/native-session.mjs"
import {openSession} from "../web/session.mjs"
import {historyOfReels,invalidEquations,separateEquations,validEquations} from "./reel.mjs"

const uniform="object Flat(n){value()=n;fallback(k)=k;fee()=42;}object Meter(base,step){value()=base;fallback(k)=k;fee()=42;}role Price=Flat|Meter;"
const selectPrice=uniform+"choose(n)={n==0=>Price(Flat(42));Price(Meter(42,3));}"
const stockFields=Array.from({length:64},(_,i)=>"x"+i)
const fixedRow="object Row("+stockFields+"){middle()=x32;}make()=Row("+
  stockFields.map((_,i)=>10+i)+");main=make().middle();"
const cell="object Cell(n){get()=n;set(v)->{n->v;}add(k)->{n->n+k;}}"
const wallet="object Wallet(n){get()=n;add(k)?->{k>100-n=>fail 42;n->n+k;}"+
  "take(k)?->{k>n=>fail 41;n->n-k;}zero()->{n->0;}}"
const pair="object Pair(a,b){left()=a;right()=b;flip()->{a->b,b->a;}}"
const rates="object Fixed(fee){cost(n)=fee;raise(k)?->{fee->fee+k;fee>99=>fail 10;}}"+
  "object Rate(base,step){cost(n)=base+n*step;unit()=step;raise(k)?->{base->base+k;base>20=>fail 11;}}"+
  "role Price=Fixed|Rate;"

// A proposed state can be constrained across object boundaries. Arithmetic
// in keep checks overflow on both sides, including inside a named rule.
function contractCases() {
  const steps = (gift,minimum) =>
    wallet+"main={a:=Wallet(60);b:=Wallet(30);r={edit a.take(5),b.add("+gift+"){"+
    "keep a.get()+b.get() else fail 65;a.get()<"+minimum+"=>fail 66;"+
    "} catch e=>e;0;};print a.get();print b.get();r;}"
  const law="keep a.get()+b.get() else fail 44;"
  const transfer=(n,k)=>wallet+"buffer items[2]:Wallet;"+
    "move(edit rows:[Wallet],n,k)?={edit rows[0].take(n) as a,rows[1].add(k) as b{"+
    law+"b.get()>40=>fail 45;}?;0;}"+
    "main={items[0]->Wallet(50);items[1]->Wallet(35);result=move(edit items,"+
    n+","+k+") catch e=>e;print items[0].get();print items[1].get();result;}"
  return [
    [steps(5,54),0,"55\n35\n"],[steps(6,54),65,"60\n30\n"],
    [steps(75,54),42,"60\n30\n"],[steps(5,56),66,"60\n30\n"],
    [transfer(5,5),0,"45\n40\n"],[transfer(5,6),44,"50\n35\n"],
    [transfer(6,6),45,"50\n35\n"],[transfer(51,99),41,"50\n35\n"],[transfer(10,75),42,"50\n35\n"],
    [cell+"main={a:=Cell(20);b:=Cell(22);edit a.set(b.get()),b.set(a.get()){"+
     law+"}?;print a.get();b.get();}",20,"22\n"],
    [cell+"main={a:=Cell(40);edit a.add(2) as p{p.get()<a.get()=>fail 43;}?;a.get();}",42],
    [cell+"main={a:=Cell(40);edit a.add(2){a.get()>41=>fail a.get();} catch e=>{print a.get();e;}0;}",42,"40\n"],
    [cell+"main={a:=Cell(40);edit a.add(2){a.get()>42=>fail 1/0;}?;a.get();}",42],
    [cell+"main={a:=Cell(40);edit a.add(2){keep a.get() else fail 42;} catch e=>{print a.get();e;}0;}",42,"40\n"],
    [pair+"rule total(x,y)=x+y;main={p:=Pair(2,42);edit p.flip(){"+
     "keep total(p.left(),p.right()) else fail 43;keep p.left()*p.right() else fail 44;}?;p.left();}",42],
    [pair+"main={p:=Pair(0xffffffff,42);edit p.flip(){keep p.left()+p.right() else fail 43;}"+
     " catch e=>{print p.right();e;}0;}",43,"42\n"],
    [pair+"main={p:=Pair(2,42);edit p.flip(){keep (p.left()^p.right())*2 else fail 43;}?;p.left();}",42],
    [cell+"main={a:=Cell(40);edit a.add(2){a.get()!=42=>fail 42;} catch e=>e;"+
     "edit a.set(40){keep a.get() else fail 37;} catch e=>a.get();0;}",42],
    [cell+"main={a:=Cell(0);each i<42{edit a.add(1){a.get()>42=>fail 70;}?;}a.get();}",42],
    [cell+"main={a:=Cell(40);b:=Cell(2);edit a.add(2),b.set(0){"+
     "keep a.get()+b.get() else fail 1;keep a.get() else fail 42;true=>fail 1/0;}"+
     " catch e=>{print a.get();print b.get();e;}0;}",42,"40\n2\n"],
    [cell+"main={a:=Cell(40);edit a.add(1) as p{false=>fail 4;}?;"+
     "edit a.add(1) as p{p.get()==0=>fail 5;}?;p=a.get();p;}",42],
    [cell+"main={a:=Cell(2);edit a.add(40){keep a.get()-5 else fail 42;} catch e=>e;0;}",42],
    [cell+"main={a:=Cell(65536);edit a.add(0){keep a.get()*a.get() else fail 42;} catch e=>e;0;}",42],
    [cell+"main={a:=Cell(42);edit a.add(0){keep a.get() else fail 7;}?;a.get();}",42],
    ["object Obj(x){constant()=5;get()=x;inc()->{x->x+1;}}"+
     "main={a:=Obj(41);edit a.inc(){keep a.constant()*9 else fail 7;}?;a.get();}",42],
    [cell+"mark(n)={write n;0;}act()?={defer mark(65);a:=Cell(42);"+
     "edit a.set(0){keep a.get() else fail 42;}?;0;}main=act() catch code=>code;",42,"A"],
    [cell+"buffer s[3]:Cell;main={s[2]->Cell(40);s[1]->Cell(2);"+
     "edit s[2].add(2) as a,s[1].set(0) as b{"+law+"}?;s[2].get();}",42],
    [cell+"main={a:=Cell(1);b:=Cell(41);edit a.add(1),b.set(40){keep a.get()+b.get() else fail 1;"+
     "b.get()!=40 or a.get()!=2=>fail 2;}?;a.get()+b.get();}",42],
    [wallet+"main={a:=Wallet(25);b:=Wallet(17);edit a.take(2).add(1),b.add(1){"+
     law+"}?;a.get()+b.get();}",42]
  ]
}

function badContracts() {
  const prefix=cell+"main={a:=Cell(0);b:=Cell(1);edit "
  return [
    ...["","true=>fail 0;","1=>fail 9;","true=>42;","true=>fail false;",
      "true=>fail read;","read==9=>fail 5;","keep 42 else fail 9;","keep a.get()+2;",
      "keep a.get()+2 else 9;","keep a.get() else fail 0;","keep b.get() else fail 3;",
      "keep a.add() else fail 7;","keep a.n else fail 1;","keep a.get(1) else fail 1;",
      "keep a.get()+?e else fail 1;","keep a.get()/2 else fail 2;","keep a.get()+z else fail 2;",
      "print a.get();","a.n->2;","edit a.add(1);","true=>fail 7;;"
    ].map(body=>prefix+"a.add(1){"+body+"}?;a.get();}"),
    prefix+"a.add(1) as result;0;}",
    prefix+"a.add(1) as b{true=>fail 1;}?;0;}",
    prefix+"a.add(1) as t,b.add(1) as t{true=>fail 1;}?;0;}",
    prefix+"a.add(1) as t{true=>fail 1;}?;t.get();}",
    prefix+"a.add(1){true=>fail 1;};0;}",
    cell+"f()={a:=Cell(1);edit a.set(1){false=>fail 4;}?;0;}main=f();",
    cell+"buffer r[1]:Cell;main={edit r[0].add(1){keep r[0].get() else fail 1;}?;0;}",
    ...["f()=x==0;","f()?=x;","f(k)=x+k;"].map(f=>"object A(x){"+f+
      "inc()->{x->x+1;}}main={a:=A(1);edit a.inc(){keep a.f() else fail 1;}?;0;}"),
    cell+"noisy()={write 1;1;}main={a:=Cell(1);edit a.set(1){noisy()==0=>fail 2;}?;0;}"
  ]
}

// Fields inside a receiver use descending argument slots. A composite
// value must behave identically in a local, parameter and borrowed row.
function compositionCases() {
  const duo=pair+"object Duo(left:Pair,right:Pair){total()=left.left()+right.right();"+
    "swap()->{edit left.flip(),right.flip();}}"
  const box=cell+"object Box(v:Cell){cost()=v.get();step(k)->{edit v.add(k);}}"
  const sub=wallet+"object Sub(a:Wallet,b:Wallet){count()=a.get()+b.get();left()=a.get();"+
    "move(n)?->{edit a.take(n),b.add(n){keep a.get()+b.get() else fail 47;}?;}}"
  return [
    [box+"main=Box(Cell(40)).step(2).cost();",42],
    [box+"object Big(c:Box){step(k)->{edit c.step(k);}cost()=c.cost();}main=Big(Box(Cell(35))).step(7).cost();",42],
    [duo+"main=Duo(Pair(7,40),Pair(2,6)).swap().total();",42],
    [duo+"list d[1]:Duo;main={d[]->Duo(Pair(7,40),Pair(2,6));edit d[0].swap();d[0].total();}",42],
    [pair+"object Box(pair:Pair){get()=pair.left();replace()->{pair->Pair(42,1);}}main=Box(Pair(2,8)).replace().get();",42],
    [pair+"object Box(pair:Pair){get()=pair.left();flip()->{edit pair.flip();}}main=Box(Pair(2,42)).flip().get();",42],
    [pair+"object Box(pair:Pair,n){get()=pair.left()+n;flip()->{edit pair.flip();n->n+1;}}"+
     "main=Box(Pair(3,40),1).flip().get();",42],
    ["record Point(x,y);object Box(pos:Point){get()=pos.x;move(n)->{pos.x->pos.x+n;}}"+
     "main=Box(Point(2,9)).move(40).get();",42],
    ["record Point(x,y);object Box(pos:Point){get()=pos;move(n)->{pos->Point(pos.x+n,pos.y);}}"+
     "main=Box(Point(2,9)).move(40).get().x;",42],
    [sub+"main=Sub(Wallet(45),Wallet(1)).move(3)?.left();",42],
    [sub+"main={v:=Sub(Wallet(42),Wallet(99));edit v.move(3) catch code=>{print code;v.left();}0;}",42,"42\n"],
    [rates+"object Item(price:Price,n){total()=price.cost(n);increase(k)?->{edit price.raise(k)?;}}"+
     "main=Item(Price(Rate(1,4)),10).increase(1)?.total();",42],
    [duo+"object More(v:Duo){cost()=v.total();flip()->{edit v.swap();}}"+
     "main=More(Duo(Pair(7,40),Pair(2,6))).flip().cost();",42],
    [pair+"object Box(a:Pair){first()=a.left();step()?->{edit a.flip(){keep a.left()+a.right() else fail 50;}?;}}"+
     "main=Box(Pair(7,42)).step()?.first();",42],
    [duo+"main={v:=Duo(Pair(7,40),Pair(2,6));edit v.swap().swap().swap();v.total();}",42],
    [duo+"sum(v:Duo)=v.total();main=sum(Duo(Pair(7,40),Pair(2,6)).swap());",42],
    ["module M{"+pair+"}object Box(v:M.Pair){get()=v.right();}main=Box(M.Pair(2,42)).get();",42],
    ["module M{"+box+"}main=M.Box(M.Cell(40)).step(2).cost();",42],
    [pair+"module M[T]{object Box(v:T){get()=v.right();}}use M[Pair] as A;main=A.Box(Pair(2,42)).get();",42],
    [duo+"buffer items[1]:Duo;step(edit v:[Duo])={edit v[0].swap();v[0].total();}"+
     "main={items[0]->Duo(Pair(7,40),Pair(2,6));step(edit items);}",42]
  ]
}

function wideComposite() {
  const valid=[],invalid=[]
  for(const width of [1,2,3,7,8,9,15,16,17,32,63,64,125,126,127]) {
    const fields=Array.from({length:width},(_,i)=>"n"+i),last=fields.at(-1)
    const xs=fields.map((n,i)=>n===last?42:i).join(",")
    const wide="object Part("+fields.join(",")+"){value()="+last+";step()->{"+last+"->"+last+"+%1;}}"
    const part="Part("+xs+")"
    const composite=wide+"object Whole(w:Part){offset()=w.value();bump()->{edit w.step();}}"
    valid.push([composite+"main=Whole("+part+").bump().offset();",43])
    if(width<127)valid.push([wide+"object Whole(w:Part,delta){get()=w.value()+delta;}main=Whole("+part+",5).get();",47])
    else invalid.push(wide+"object Whole(w:Part,extra){value()=w.value();}main=0;")
  }
  return {valid,invalid}
}

// Exercise both register and stack positions near the short-displacement
// boundary. All reads must run even if only one result is used.
function projections() {
  const cases=[]
  for(const n of [1,2,3,4,5,6,7,8,9,12,15,16,17,18,24,31,32,33,63,64,65,96,126,127]) {
    for(const i of new Set([0,1,n-1,n-2,Math.floor(n/2),n-16,n-17].filter(j=>j>=0&&j<n))) {
      const fields=Array.from({length:n},(_,j)=>"f"+j).join(",")
      const values=Array.from({length:n},(_,j)=>j===i?35:j*187%255)
      const def="object Obj("+fields+"){get()=f"+i+";}"
      cases.push([def+"create()=Obj("+values+");main=7+create().get();",42])
      cases.push([def+"main=7+Obj("+values.map(()=>"read")+").get()+read;",45,"",[...values,3]])
      cases.push(["record P("+fields+");create()=P("+values+");main=7+create().f"+i+";",42])
      if(n<18)cases.push([def+"main=5+(Obj("+values.map((x,j)=>j===0?"read":x)+").get()+2);",42,"",[values[0]]])
    }
  }
  return cases
}

// Straight-line transitions may use the same constant-update encoding as
// handwritten arithmetic. Compare full u32 values, not just exit bytes.
const meter="object Meter(v){get()=v;add(k)->{v->v+%k;}same()->{}"+
  "mix(mask,n)->{v->(v^mask)+%n;}sub(k)->{v->v-%k;}}"

// Exercise packed updates and their fallback under every ordering of
// two ordinary binary operations. Print every full value to expose the
// first mismatch, including overflow and shifts of more than 31 bits.
const pose="object P(x,y){a()=x;b()=y;swap()->{x->y,y->x;}"+
  "both(k,n)->{x->x+%k,y->y-%n;}first(k)->{x->x+k;}second(k)->{y->y-k;}"+
  "copy()->{x->y;y->x;}same()->{}half(k)->{y->y/k;}}"

function wideEdit(n) {
  const fields=Array.from({length:n},(_,i)=>"k"+i),last=fields.at(-1)
  return "object Tuple("+fields+"){get()="+last+";bump()->{"+last+"->"+last+"+%1;}}"+
         "main={t:=Tuple("+fields.map((_,i)=>i===n-1?"read":i)+");edit t.bump();t.get();}"
}

function fieldCases() {
  const cases=[]
  const show=(body,a,b,input=[40,9])=>cases.push([pose+
    "main={v:=P(read,read);"+body+"print v.a();print v.b();read;}",42,
    a+"\n"+b+"\n",[...input,42]])
  show("edit v.swap();",9,40)
  show("edit v.copy();",9,9)
  show("edit v.both(2,1);",42,8)
  show("edit v.first(1);edit v.first(1);",42,9)
  show("edit v.first(2);edit v.second(1);",42,8)
  show("edit v.same();",40,9)
  show("edit v.swap().first(3).swap();",40,12)
  show("edit v.both(v.b(),v.a());",49,4294967265)
  show("when read==1{edit v.swap();}edit v.second(1);",9,39,[40,9,1])
  show("when read==1{edit v.swap();}edit v.second(1);",40,8,[40,9,0])
  show("each i<3{edit v.both(i,1);}",43,6)
  show("edit v.first(1);when read==0{edit v.first(3);}edit v.first(1);",42,9,[40,9,1])
  for(const i of [2,3,7,8,16,32,64,126,127])cases.push([wideEdit(i),42,"",[41]])
  const embedded=pose+"object Frame(beg,p:P,end){a()=p.a();b()=p.b();one()=beg;last()=end;"+
    "turn()->{edit p.swap();}shift(k)->{edit p.first(k);}}"
  cases.push(
    [embedded+"main={v:=Frame(71,P(3,40),97);edit v.turn();edit v.shift(2);"+
     "print v.one();print v.b();print v.last();v.a();}",42,"71\n3\n97\n"],
    [pose+"main=P(40,9).both(2,3).a();",42],
    [pose+"main=P(read,42).copy().a();",42,"",[17]],
    [pose+"main={x:=P(41,0);x.first(1).a();}",42],
    [pose+"main={v:=P(40,9);n=read;edit v.first(n*2);v.a();}",42,"",[1]],
    [pose+"main={x:=P(42,0);x.first(read).a();}",42,"",[0]],
    [pose+"buffer vals[1]:P;main={vals[0]->P(30,12);sum:=0;each p in vals{sum->sum+p.a()+p.b();}sum;}",42],
    [pose+"main=P(17,42).swap().a();",42],
    [pose+"main={v:=P(read,2);edit v.first(1);v.a();}",42,"",[41]],
    [pose+"main={v:=P(read,2);edit v.first(1);v.b();}",2,"",[41]],
    [pose+"main={v:=P(1,read);edit v.swap();v.a()+v.b();}",42,"",[41]],
    [pose+"main={v:=P(read,read);edit v.swap();v.a()-v.b();}",42,"",[3,45]],
    [pose+"main={v:=P(read,read);edit v.swap();v.b()-v.a();}",42,"",[45,3]],
    [pose+"main={v:=P(read,read);edit v.copy();v.b()+v.a();}",42,"",[8,21]],
    [pose+"main={v:=P(read,read);v.a()+v.a();}",42,"",[21,87]],
    [pose+"main={v:=P(read,read);edit v.first(5);v.a();}",42,"",[37,4]],
    [pose+"main={v:=P(read,read);v.b();}",42,"",[7,42]],
    [pose+"main={v:=P(read,read);edit v.swap();read;}",42,"",[7,14,42]],
    [pose+"main={v:=P(read,read);v.a()-v.b();}",42,"",[45,3]],
    [pose+"f(a,b)={v:=P(a,b);edit v.swap();v.a()-v.b();}main=f(read,read);",42,"",[3,45]],
    [pose+"f(a,b)={v:=P(a,b);edit v.both(2,1);v.a();}main=f(40,17);",42],
    [pose+"f(a)={v:=P(a,read);v.b()+v.a();}main=f(1);",42,"",[41]],
    [pose+"main={x:=P(40,8);y:=P(31,2);edit x.first(y.b()),y.second(2);print y.b();x.a();}",42,"0\n"],
    ["object Empty(x,y){first()=x;change(a)->{y->y/a;y->x;}}main=Empty(42,2).change(1).first();",42],
    ["object Sign(x,up:bool){get()=up;flip()->{up->x!=0;}}main={v:=Sign(1,false);edit v.flip();v.get()=>42;1;}",42]
  )
  return cases
}

function arithmeticTransitions() {
  const ops = [
    ["+%",(a,b)=>a+b],["-%",(a,b)=>a-b],["*%",Math.imul],
    ["/",(a,b)=>Math.floor(a/b)],["%",(a,b)=>a%b],["^",(a,b)=>a^b],
    ["&",(a,b)=>a&b],["|",(a,b)=>a|b],["<<",(a,b)=>a<<b],[">>",(a,b)=>a>>>b]
  ]
  const pairs=[[0,0],[1,0xffffffff],[8191,4294967295],[8192,32767],[4097,16],
               [210,4],[1,1],[512,2048],[0xffffffff,3]]
  const cases=[]
  for(const [first,f] of ops)for(const [second,g] of ops)for(const reverse of [false,true]) {
    let value=0xfffffff8,out=""
    let program="object Sample(n){get()=n;apply("+(reverse?"y,x":"x,y")+
      ")->{n->(n"+first+"x)"+second+"y;}}main={x:=Sample("+value+");"
    for(let [a,b] of pairs) {
      if((first==="/"||first==="%")&&!a)a=1
      if((second==="/"||second==="%")&&!b)b=1
      value=g(f(value,a)>>>0,b)>>>0
      program+="edit x.apply("+(reverse?[b,a]:[a,b]).join(",")+");print x.get();"
      out+=value+"\n"
    }
    cases.push([program+"0;}",0,out])
  }
  return cases
}

function updateCases() {
  const withValue=(body,initial=40)=>meter+"main={x:=Meter("+initial+");"+body+"x.get();}"
  const cases=[
    [withValue("edit x.add(1);edit x.add(1);"),42],
    [withValue("edit x.add(1);edit x.same();edit x.add(1);"),42],
    [withValue("edit x.add(1);edit x.sub(1);edit x.add(2);"),42],
    [withValue("edit x.add(0xffff_ffff);edit x.add(3);"),42],
    [withValue("edit x.mix(2,0);"),42],
    [withValue("edit x.mix(0,2);"),42],
    [withValue("edit x.mix(8192,2);edit x.mix(8192,0);"),42],
    [withValue("k=read;edit x.mix(k,1);"),42,"",[1]],
    [withValue("k=read;edit x.mix(1,k);"),42,"",[1]],
    [withValue("when read==0{edit x.add(3);}edit x.sub(1);"),42,"",[0]],
    [withValue("when read==0{edit x.add(3);}edit x.sub(1);"),39,"",[1]],
    [withValue("edit x.add(2);when read==0{edit x.sub(1);}edit x.add(1);"),43,"",[1]],
    [withValue("each i<3{edit x.add(2);}edit x.sub(4);"),42],
    [withValue("edit x.add(3);print x.get();edit x.sub(1);"),42,"43\n"],
    [withValue("edit x.add(1);edit x.add(1){x.get()>41=>fail 45;} catch code=>x.get();"),41],
    [withValue("edit x.add(1);edit x.add(1).add(1);edit x.sub(1);"),42],
    [withValue("other:=Meter(1);edit other.add(2),x.add(2);print other.get();"),42,"3\n"],
    [meter+"main=Meter(41).mix(1,2).get();",42],
    [meter+"main=Meter(read).mix(read,2).get();",42,"",[41,1]],
    [meter+"main=Meter(read).mix(read,read).get();",42,"",[41,1,2]],
    ["object T(v){get()=v;f(x,y)->{v->(v/x)-y;}}main=T(132).f(3,2).get();",42],
    ["object T(v){get()=v;f(x,y)->{v->(v-x)/y;}}main=T(133).f(7,3).get();",42],
    ["object T(v){get()=v;f(x,y)->{v->(v-y)/x;}}main=T(133).f(3,7).get();",42],
    ["object T(v){get()=v;f(x,y)->{v->(v/x)+y;}}main=T(82).f(2,1).get();",42],
    ["object T(v){get()=v;f(x,y)->{v->(v*x)+y;}}main=T(20).f(2,2).get();",42]
  ]
  let v=0xffff_fffe, code="", output=""
  for(let i=0;i<256;i++) {
    const mask=(i*63+9)&8191, n=(i*83+7)&8191
    v=((v^mask)+n)>>>0
    code+="edit x.mix("+mask+","+n+");"
    if(i%17===0||i===255){code+="print x.get();";output+=v+"\n"}
  }
  cases.push([meter+"main={x:=Meter(0xffff_fffe);"+code+"0;}",0,output])
  return cases
}

// Every edit participant contributes exactly one observation to the sum.
// An unrelated object in the same scope must not leak into the group.
const reservoir="object Stock(free,held){"+
  "edit{keep free+held else fail 41;held>6=>fail 42;}"+
  "left()=free;booked()=held;reserve(n)?->{free->free-%n,held->held+%n;}"+
  "release(n)?->{free->free+%n,held->held-%n;}"+
  "reset(a,b)?->{a==0=>Stock(a,b);free->a,held->b;}"+
  "bypass(a)?->{a!=0=>Stock(a,0);free->a;}"+
  "nested(n)?->{n==0=>fail 47;free->free-%n,held->held+%n;}}"

function pureUpdates() {
  const guard="checked(k)? pure={k>41=>fail 44;k+1;}"
  const schedule=pose+"object Frame(anchor:P,total){get()=total;step(n)->{total->total+anchor.a()*n;}}"
  return [
    [cell+"main={v:=Cell(41);total:=1;total->total+v.get();total;}",42],
    [cell+"main={v:=Cell(41);total:=0;total->v.add(1).get();print v.get();total;}",42,"41\n"],
    [cell+"main={v:=Cell(41);v->v.add(1);v.get();}",42],
    [cell+"main={a:=Cell(20);b:=Cell(22);x:=0;y:=0;x->a.get(),y->b.get();x+y;}",42],
    [cell+"main={a:=Cell(2);x:=39;y:=40;x->a.add(y).get(),y->a.add(x).get();print y;x;}",42,"41\n"],
    [cell+"record R(n);main={x:=R(0);c=Cell(42);x.n->c.get();x.n;}",42],
    [cell+"buffer rows[1]:Cell;main={rows[0]->Cell(7);x:=0;x->rows[0].add(35).get();x;}",42],
    [cell+"list rows[2]:Cell;main={rows[]->Cell(0);rows[]->Cell(42);rows.size->rows[0].get();rows.size;}",0],
    [cell+"main={v:=Cell(40);x:=0;x->v.add(v.get()-38).get();x;}",42],
    [rates+"list a[2]:Price;main={a[]->Price(Fixed(12));a[]->Price(Rate(15,3));"+
      "total:=0;each item in a{total->total+item.cost(5);}total;}",42],
    [wallet+"main={x:=0;w=Wallet(40);x->w.add(2)?.get();x;}",42],
    [wallet+"main={x:=0;w=Wallet(40);x->w.add(62)?.get();x;}",42],
    [schedule+"main=Frame(P(8,3),2).step(5).get();",42],
    ["double(k) pure=k+k;main={n:=21;n->double(n);n;}",42],
    ["above(k) pure=k>7;main={ready:=false;ready->above(9);ready=>42;0;}",42],
    ["record P(x,y);make(k) pure=P(k,2);main={v:=P(1,2);v->make(40);v.x+v.y;}",42],
    ["first(x:[u8]) pure=x[0];main={v:=1;v->first(\"*\");v;}",42],
    [guard+"main={x:=0;x->checked(42) catch code=>code-2;x;}",42],
    [guard+"main={x:=0;x->checked(41)?;x;}",42],
    [guard+"main={x:=0;x->checked(42)?;x;}",44],
    [guard+"f(k)?={x:=3;y:=7;x->11,y->checked(k)?;x+y;}main=f(42) catch e=>e;",44],
    [guard+"f(k)?={x:=3;y:=7;x->11,y->checked(k)?;x+y;}main=f(30) catch e=>e;",42],
    [reservoir+"main={x:=0;item=Stock(42,0);x->item.reserve(1)?.left()+1;x;}",42]
  ]
}

function badPureUpdates() {
  const set=rhs=>cell+"main={x:=Cell(40);v:=0;v->"+rhs+";v;}"
  return [
    set("x.add(read).get()"),set("x.add(tcp.port(1)).get()"),
    "noisy()={print 2;2;}"+set("x.add(noisy()).get()"),
    "f() pure=42;"+set("f()+read"),
    "f() pure=read;"+set("f()"),
    "f(x) pure=x;"+set("f(read)"),
    "f(n)=n;object T(n){bad()->{n->f(n);}}main=0;",
    set("later()")+"later() pure=42;",
    "f(n)? pure=n;"+set("f(42)"),
    "f(n)? pure=n;"+set("f(42) catch e=>read"),
    "object X(n){get()=n;}main={v:=X(42);x:=0;x->v.n;x;}",
    cell+"buffer rows[1]:Cell;f(edit a:[Cell])={edit a[0].add(1);1;}main={x:=0;x->f(edit rows);x;}"
  ]
}

function lawCases() {
  const run=(ops,code,free,held)=>[reservoir+"main={s:=Stock(10,0);code={edit s."+ops+
    " catch e=>e;0;};print s.left();print s.booked();code;}",code,free+"\n"+held+"\n"]
  const role=reservoir+"object Other(free){left()=free;reserve(n)?->{n>free=>fail 77;free->free-n;}}"+
    "role Item=Other|Stock;"
  const batch=role+"list items[2]:Item;main={items[]->Item(Other(20));items[]->Item(Stock(10,0));"+
    "code={edit items[0].reserve(2),items[1].reserve("
  const end=") catch e=>e;0;};each x in items{print x.left();}code;}"
  const nested=reservoir+"object Cart(stock:Stock,quota){edit{stock.booked()>quota=>fail 66;}"+
    "left()=stock.left();buy(k)?->{edit stock.reserve(k)?;}}"+
    "main={c:=Cart(Stock(10,0),5);edit c.buy("
  const order=") catch e=>{print c.left();e;}c.left();}"
  const product="object Rect(w,h){edit{keep w*h else fail 54;}x()=w;"+
    "resize(a,b)?->{w->a,h->b;}}"
  const swap="object Swap(a,b,c){edit{keep c+a else fail 45;keep (a+c)+b else fail 46;}"+
    "get()=a;change(x,y,z)?->{a->x,b->y,c->z;}}"
  return [
    run("reserve(3)",0,7,3),run("reserve(7)",42,10,0),run("reserve(12)",41,10,0),
    run("reserve(3).release(2)",0,9,1),run("reserve(3).release(4)",41,10,0),
    run("reserve(3).reserve(4).release(7)",42,10,0),run("reserve(7).release(1/0)",42,10,0),
    run("release(1)",41,10,0),run("reset(6,4)",0,6,4),run("reset(6,5)",41,10,0),
    run("reset(0,10)",42,10,0),run("reset(0,12)",41,10,0),run("reset(11,9)",41,10,0),
    run("bypass(55)",41,10,0),run("bypass(10)",0,10,0),
    run("nested(0)",47,10,0),run("nested(7)",42,10,0),
    [reservoir+"main=Stock(10,0).reserve(7)?.left();",42],
    [reservoir+"log(n)={print n;0;}go()?={defer log(2);defer log(4);"+
      "s:=Stock(10,0);edit s.reserve(7)?;s.left();}main=go()?;",42,"4\n2\n"],
    [reservoir+"log(n)={print n;0;}go()?={defer log(2);defer log(4);"+
      "true=>fail 42;Stock(10,0);}main=go()?.left();",42,"4\n2\n"],
    [reservoir+"main=(Stock(10,0).reserve(7) catch e=>Stock(e,0)).left();",42],
    [reservoir+"main={s:=Stock(10,0);print s.reserve(4)?.left();s.left();}",10,"6\n"],
    [reservoir+"main=Stock(0,12).booked();",12],
    [reservoir+"main=Stock(4294967295,1).reserve(0)?.booked();",41],
    [reservoir+"main={x:=Stock(10,0);y:=Stock(10,0);edit x.reserve(3),y.reserve(7)"+
      " catch e=>{print x.left();print y.left();e;}0;}",42,"10\n10\n"],
    [reservoir+"main={x:=Stock(10,0);y:=Stock(10,0);edit x.reserve(3),y.reserve(5){"+
      "keep sum(.left()) else fail 88;} catch e=>{print x.left();print y.left();e;}0;}",88,"10\n10\n"],
    [role+"main=Item(Stock(10,0)).reserve(7)?.left();",42],
    [batch+"6"+end,0,"18\n4\n"],[batch+"7"+end,42,"20\n10\n"],
    [nested+"5"+order,5],[nested+"6"+order,66,"10\n"],[nested+"7"+order,42,"10\n"],
    [swap+"main=Swap(1,2,3).change(3,2,1)?.get();",3],
    [swap+"main=Swap(1,2,3).change(1,4,3)?.get();",46],
    [swap+"main=Swap(1,2,3).change(2,1,3)?.get();",45],
    [product+"main=Rect(6,7).resize(42,1)?.x();",42],
    [product+"main=Rect(0,1).resize(65536,65536)?.x();",54],
    [product+"main=Rect(65536,65536).resize(1,0)?.x();",54],
    ["rule cost(a,b)=a*2+b;object X(x,y){edit{keep cost(x,y) else fail 52;}"+
      "move(k)?->{x->x-k,y->y+k*2;}get()=y;}main=X(10,22).move(10)?.get();",42],
    ["object X(x,y){edit{keep x-y else fail 46;}same()?->{}get()=x;}main=X(0,1).same()?.get();",46],
    ["object X(x,y){edit{keep x^y else fail 46;}swap()?->{x->y,y->x;}get()=x;}main=X(5,42).swap()?.get();",42],
    ["object X(ok:bool,v){edit{!ok=>fail v;}test()?->{ok->false;}get()=v;}main=X(true,42).test()?.get();",42],
    ["f(n) pure=n>5;object X(x){edit{f(x)=>fail 42;}set(k)?->{x->k;}get()=x;}main=X(5).set(6)?.get();",42],
    ["module M{"+reservoir+"}main=M.Stock(10,0).reserve(7)?.left();",42],
    ["module M[T]{object X(k:T,v){edit{v>9=>fail 42;}set(n)?->{v->n;}get()=v;}}"+
      "use M[u32] as U;main=U.X(1,0).set(10)?.get();",42],
    ["object Keep(k){edit()=k;}main=Keep(42).edit();",42]
  ]
}

function lawWidths(){
  const valid=[],invalid=[]
  for(const [limit,formula] of [[127,"k#<1=>fail 45;"],[126,"keep k# else fail 45;"],[123,"keep k0+k# else fail 45;"]]){
    for(const width of [limit,limit+1]){
      const fields=Array.from({length:width},(_,i)=>"k"+i),last=fields.at(-1)
      const values=fields.map((_,i)=>i===width-1?42:i)
      const base="object W("+fields+"){edit{"+formula.replace("#",String(width-1))+"};"+
        "get()="+last+";same()?->{}clear()?->{"+last+"->0;}}main=W("+values+")."
      if(width===limit)valid.push([base+"same()?.get();",42],[base+"clear()?.get();",45])
      else invalid.push(base+"clear()?.get();")
    }
  }
  return {valid,invalid}
}

function badLaws() {
  const law=(body,method="add(k)?->{v->v+k;}")=>"object X(v){edit{"+body+"}"+method+"}main=0;"
  return [
    law(""),law("v>10=>fail 0;"),law("v>10=>fail true;"),law("v>10=>fail read;"),
    law("v>10=>42;"),law("v>10=>fail 1;","add(k)->{v->v+k;}"),
    law("v=>fail 2;"),law("read>1=>fail 4;"),law("keep 0 else fail 41;"),
    law("keep v->? else fail 41;"),law("keep v>0 else fail 41;"),law("keep v else 41;"),
    law("keep sum(.get()) else fail 41;"),law("v->4;"),law("v>2=>fail 1;","edit{v>3=>fail 2;}"),
    "object X(v){get()=v;edit{v>1=>fail 1;}set(k)?->{v->k;}}main=0;",
    "object X(v:bool){edit{keep v else fail 1;}reset()?->{v->true;}}main=0;",
    "noisy()={print 1;false;}"+law("noisy()=>fail 41;"),
    "buffer data[1];"+law("data[0]>1=>fail 41;"),
    "f(n)? pure=n;"+law("f(v)?>1=>fail 41;"),
    reservoir+"main=Stock(10,0).reserve(1).left();",
    reservoir+"main={a:=Stock(10,0);edit a.release(1);a.left();}"
  ]
}

// One invariant, several directions. The solver checks the original
// receiver, the supplied expressions and every inverse operation.
const tile="object Tile(w,h){edit{keep w*h else fail 41;h<2=>fail 42;}width()=w;height()=h;"+
  "resize(n)?->{keep w->n,h->?;}tall(n)?->{keep w->?,h->n;}}"
function equationCases() {
  const rect=(width,height,op,status)=>[tile+"main=Tile("+width+","+height+")."+op+";",status]
  const change=(formula,action,x,y,n,answer,extra="")=>[
    "object Test(a,b){edit{keep "+formula+" else fail 43;"+extra+"}"+
    "set(n)?->{"+action+"}get()=b;}main=Test("+x+","+y+").set("+n+")?.get();",answer]
  const clip="rule offset(len,unit)=unit*len;rule edge(t,span)=span+t;"+
    "object Part(x,y,z){edit{keep edge(x,offset(y,z)) else fail 47;}"+
    "at(n)?->{keep x->n,y->?;}count()=y;}"
  const capped=tile.replace("h<2","w>8")
  const pair=tile+"object Box(v:Tile,n){x()=v.width();move(k)?->{edit v.resize(k)?;}}"
  const sides=tile+"object Line(size){width()=size;resize(n)?->{size->n;}}role Shape=Tile|Line;"
  const cases=[
    rect(6,7,"resize(3)?.height()",14),rect(6,7,"resize(3)?.width()",3),
    rect(6,7,"resize(3)?.tall(6)?.width()",7),rect(6,7,"tall(3)?.height()",3),
    rect(6,7,"resize(5)?.height()",41),rect(6,7,"resize(0)?.height()",41),
    rect(6,7,"resize(42)?.height()",42),rect(6,7,"tall(1)?.height()",42),
    rect(0,7,"resize(0)?.height()",41),rect(0,7,"tall(7)?.width()",0),
    rect(65536,65536,"resize(1)?.height()",41),
    rect(0xffffffff,1,"resize(0x5555_5555)?.height()",3),
    rect(6,7,"resize(5)?.tall(1/0)?.height()",41),
    [capped+"main=Tile(6,7).resize(14)?.height();",42],
    [tile+"main={r:=Tile(6,7);print r.resize(3)?.height();r.height();}",7,"14\n"],
    [tile+"main={r:=Tile(6,7);code={edit r.resize(3).tall(4) catch e=>e;0;};"+
      "print r.width();print r.height();code;}",41,"6\n7\n"],
    [tile+"main={x:=Tile(6,7);y:=Tile(4,6);edit x.resize(7),y.resize(8)?;x.height()+y.height();}",9],
    [tile+"main={x:=Tile(6,7);y:=Tile(4,6);code={edit x.resize(7),y.resize(5) catch e=>e;0;};"+
      "print x.width();print y.height();code;}",41,"6\n6\n"],
    [tile+"main={x:=Tile(6,7);y:=Tile(4,6);code={edit x.resize(7),y.resize(8)"+
      "{keep sum(.height()) else fail 50;} catch e=>e;0;};print x.width();print y.height();code;}",50,"6\n6\n"],
    [pair+"main=Box(Tile(6,7),1).move(3)?.x();",3],
    [pair+"main=Box(Tile(6,7),1).move(0)?.x();",41],
    [sides+"main=Shape(Tile(6,7)).resize(3)?.width();",3],
    [sides+"list rows[2]:Shape;main={rows[]->Shape(Tile(6,7));rows[]->Shape(Line(9));"+
      "edit rows[0].resize(7),rows[1].resize(8)?;rows[0].width()+rows[1].width();}",15],
    [clip+"main=Part(100,15,4).at(112)?.count();",12],
    [clip+"main=Part(100,15,4).at(113)?.count();",47],
    [clip+"main=Part(0xffff_ffff,1,1).at(0)?.count();",47],
    [clip.replace("x->n,y->?","y->?,x->n")+"main=Part(100,15,4).at(112)?.count();",12],
    ["rule price(old,n)=old+n;object V(a,b,c){edit{keep price(b,a)+c else fail 48;}"+
      "go(x,y)?->{keep c->x,a->?,b->y;}v()=a;}main=V(1,2,3).go(1,1)?.v();",4],
    ["object V(a,b,c){edit{keep a+b else fail 44;keep c+a else fail 45;}"+
      "go(n)?->{keep a->n,b->?;}v()=b;}main=V(1,2,3).go(2)?.v();",45],
    ["object V(a,b,c){edit{keep a+c else fail 44;keep a+b else fail 45;}"+
      "go(n)?->{keep a->n,b->?;keep c->?;}v()=b;}main=V(1,2,3).go(2)?.v();",1],
    ["object V(a,b,c){edit{keep a+b+c else fail 45;c<a=>fail 46;}"+
      "go(n)?->{keep a->b,b->a,c->?;}v()=b;}main=V(1,2,3).go(2)?.v();",1],
    ["object V(a,b,c){edit{keep a+b else fail 45;c==9=>fail 46;}"+
      "go(n)?->{keep a->n,b->?;}v()=b;}main=V(1,2,9).go(2)?.v();",46],
    ["object V(a,b){edit{keep a+b else fail a+10;}"+
      "go(n)?->{keep a->n,b->? else fail 47;}v()=b;}main=V(1,2).go(4)?.v();",47],
    ["object V(a,b){edit{keep a+b else fail a+10;}"+
      "go(n)?->{keep a->n,b->? else fail 47;}v()=b;}main=V(1,2).go(2)?.v();",1],
    ["bad=43;object V(a,b){edit {keep a+b else fail bad;}"+
      "set(n)?->{keep a->n,b->?;}get()=b;}main=V(1,2).set(5)?.get();",43],
    ["object V(a,b){edit{keep a+b else fail 43;}"+
      "ok(n)?->{keep a->n,b->?;}wrong(n)?->{a->n;}get()=a;}main=V(1,2).wrong(3)?.get();",43],
    ["object V(a,b){edit{keep a+b else fail 43;}"+
      "wrong(n)?->{a->n;}ok(n)?->{keep a->n,b->?;}get()=a;}main=V(1,2).wrong(3)?.get();",43],
    ["object V(a,b){edit{keep a+b else fail 43;}"+
      "ok(n)?->{n>10=>V(1,1);keep a->n,b->?;}get()=a;}main=V(1,2).ok(11)?.get();",43],
    change("a+b","keep a->n,b->?;",40,2,0,42),
    change("a+b","keep b->?,a->n;",40,2,0,42),
    change("a+b","keep a->n,b->?;",40,2,43,43),
    change("a+b","keep a->a+n,b->?;",40,2,0xffffffff,43),
    change("a+b","keep a->n-3,b->?;",40,2,2,43),
    change("a+b","keep a->n*n,b->?;",40,2,65536,43),
    change("a+b","keep a->n,b->?;",0xffffffff,1,0,43),
    change("a+b","keep a->n,b->?;",0xffffffff,0,0,0xffffffff),
    change("a+b","a->n;keep b->?;",40,2,3,39),
    change("a+b","keep a->n,b->?;b->b+1;",40,2,3,43),
    change("a+b","keep a->n,b->?;keep b->?,a->a+1;",40,2,2,39),
    change("a+b","slot=n+1;keep a->slot,b->?;",40,2,2,39),
    change("a+b","a->0;when n==1{keep a->n,b->?;}",40,2,2,43),
    change("a+b","a->0;each i<n{keep a->i,b->?;}",40,2,0,43),
    change("a+b","z={keep a->n,b->?;0;};b->b+1;",40,2,2,43),
    change("a+b","keep a->n,b->?;",40,2,2,44,"b>39=>fail 44;"),
    change("a+b","keep a->n,b->?;",40,2,2,46,"b<1=>fail 44;a+b>41=>fail 46;"),
    change("a+b","keep a->n,b->?;",40,2,2,45,"b>39=>fail b+5;"),
    change("a-b","keep a->n,b->?;",10,6,7,3),
    change("b-a","keep a->n,b->?;",6,10,7,11),
    change("b-a","keep a->n,b->?;",6,10,0xffffffff,43),
    change("a^b","keep a->n,b->?;",5,42,5,42),
    change("a+b+a","keep a->n,b->?;",10,22,0,42),
    change("b","keep b->?;",0,42,5,42),
    change("b*0","keep b->?;",0,42,5,43),
    change("0*b","keep b->?;",0,42,5,43),
    change("(a+3)*b","keep a->n,b->?;",3,7,0,14),
    change("a+3*b","keep a->n,b->?;",3,7,5,43),
    change("a+3*b","keep a->n,b->?;",3,7,6,6)
  ]
  for(const op of ["<",">","==","!=","<=",">="])for(const field of ["a","b"]) {
    const value=field==="a"?5:7
    const reject=({"<":value<7,">":value>7,"==":value===7,"!=":value!==7,"<=":value<=7,">=":value>=7})[op]
    cases.push(change("a+b","keep b->?,a->n;",4,8,5,reject?44:7,field+op+"7=>fail 44;"))
  }
  for(const width of [2,3,15,31,60,100,120,122]) {
    const names=Array.from({length:width},(_,i)=>"f"+i)
    const last=names[width-1]
    const values=names.map((_,i)=>i+1)
    const row="object Row("+names+"){edit{keep f0+"+last+" else fail 44;}"+
      "go(n)?->{keep "+last+"->?,f0->n;}amount()="+last+";first()=f0;}"
    cases.push([row+"main={r:=Row("+values+");edit r.go(0)?;r.amount();}",width+1])
  }
  return cases
}
function badEquations() {
  const def=(formula,action)=>"object X(a,b,c){edit{keep "+formula+" else fail 41;}"+
    "set(n)?->{keep "+action+";}}main=0;"
  return [
    def("a+b","a->1,b->5"),def("a+b","a->?,b->?"),def("a+b","a->?,a->3"),
    def("a+b","a->?,b->3,b->5"),def("a+b","a->?,c->1"),def("a+b","a->2,c->?"),
    def("a+b","a->?,b->read"),def("a+b","a->?,b->11/2"),def("a+b","a->?,b->true"),
    def("a+b","a->?,b->n%2"),def("a+b","a->?,b->1+?"),def("a+b","a->?,b->n else fail 0"),
    def("a+b","a->?,b->n else 55"),def("a+b","a->?,n->1"),def("a+b","a->?,"),
    def("a+b","a->? b->n"),def("a+b","a->?;keep c->?"),
    def("a+a+b","a->?,b->n"),def("a+b","a->?,b->n").replace("41;","41;keep a+c else fail 42;"),
    def("a+b","a->?,b->n").replace("fail 41","fail b+5"),
    def("a+b","a->?,b->n").replace("keep a+b else fail 41;","b>0=>fail 1;"),
    def("a+b","a->?,b->n").replace("X(a,b,c)","X(a,b,c:bool)").replace("b->n","c->n"),
    def("a+b","a->?,b->n").replace("keep a->?","x:=n;keep x->?"),
    def("a+b","a->?,b->n").replace("a->?","a->?+1"),
    "object X(a,b){set(n)?->{keep a->n,b->?;}}main=0;",
    def("a+b","a->?,b->n").replace("keep a->?","a->?"),
    "object X(a,b){edit{keep a+b else fail 1;}readOnly()={keep a->?,b->4;0;}}main=0;",
    "main={a:=1;b:=1;keep a->2,b->?;a;}"
  ]
}

const unit="object Unit(n){get()=n;set(v)->{n->v;}}"
const wideUnit="object Wide(n,scale){get()=n*scale;set(v)->{n->v;}}"
const grade="object Grade(n,low:bool){get()={low=>n;n*2;}set(v)->{n->v;}}"
const bundle=unit+wideUnit+grade+"role Cost=Unit|Wide|Grade;"
const sumChildren=bundle+
  "object Bundle(a:Unit,b:Cost,c:Wide){edit{keep sum(.get()) else fail 42;}"+
  "change(x,y,z)?->{edit a.set(x),b.set(y),c.set(z);}left()=a.get();mid()=b.get();}"+
  "main={t:=Bundle(Unit(50),Cost(Grade(3,false)),Wide(2,3));"+
  "edit t.change(42,4,4)?;t.left();}"
const allowance=(balance,body,init="20,Wide(5,4)")=>wideUnit+
  "object Room(free,child:Wide){edit{keep "+balance+" else fail 42;}"+
  "set(k)?->{"+body+"}left()=free;}main=Room("+init+").set(3)?.left();"
function childCases(){
  const step="edit child.set(k);keep free->?;"
  const group=allowance("free+child.get()",step)
  return [
    [sumChildren,42],
    [sumChildren.replace("sum(.get())","a.get()+b.get()+c.get()"),42],
    [sumChildren.replace("42,4,4)?;","42,4,5) catch e=>t.left();"),50],
    [sumChildren.replace("42,4,4)?;","42,4,5) catch e=>e;"),42],
    [sumChildren.replace("Grade(3,false)","Unit(6)").replace("42,4,4","42,8,4"),42],
    [sumChildren.replace("Grade(3,false)","Wide(1,6)").replace("42,4,4","44,1,4").replace("t.left();","t.mid();"),6],
    [group,28],
    [group.replace("Wide(5,4)","Wide(2,30)"),42],
    [group.replace("20,Wide(5,4)","0xffffffff,Wide(5,4)"),42],
    [group.replace("free+child.get()","child.get()+free"),28],
    [group.replace("edit child.set(k);","free->0;edit child.set(k);"),28],
    [group.replace("n*scale","scale"),20],
    [group.replace("n*scale","45"),20],
    [group.replace("n*scale","n"),22],
    [group.replace("child.set(k);","child.set(k).set(k+1);"),24],
    [group.replace("42;}","42;free>25=>fail 19;}"),19],
    [group.replace("keep free+","before(child).get()<4=>fail 23;keep free+"),28],
    [group.replace("keep free+","before(child).get()>4=>fail 23;keep free+"),23],
    ["rule total(x,y)=x+2*y;"+allowance("total(free,child.get())",step),36],
    [allowance("child.get()-free",step,"12,Wide(5,4)"),4],
    [allowance("free*child.get()",step,"18,Wide(5,4)"),30],
    [allowance("free*child.get()",step),42],
    [allowance("free^child.get()",step),12],
    [allowance("free+child.get()+child.get()",step),36],
    [allowance("free+child.get()","keep free->?;"),20],
    [allowance("free+child.get()","edit child.set(k);keep free->? else fail 33;","1,Wide(2,4)"),33],
    [unit+"object Box(child:Unit){edit{keep child.get() else fail 42;}set(k)?->{edit child.set(k);}}"+
      "main={b:=Box(Unit(1));edit b.set(11) catch e=>e;0;}",42]
  ]
}
function childCasesDeep(){
  const role=bundle+"object Budget(free,item:Cost){edit{keep item.get()+free else fail 43;}"+
    "set(n)?->{edit item.set(n);keep free->?;}left()=free;}"+
    "quote(rate:Cost)?=Budget(50,rate).set(6)?.left();"
  const credit=unit+"object Room(credit,part:Unit,free){edit{keep credit+part.get()+free else fail 71;}"+
    "resize(x,y)?->{edit part.set(x);keep credit->y,free->?;}"+
    "total()=credit+free+part.get();left()=free;}"+
    "main=Room(4,Unit(6),50).resize(8,10)?.left();"
  const nested=wideUnit+"object Outer(child:Wide){cost()=child.get();set(x)->{edit child.set(x);}}"+
    "object Meter(free,src:Outer){edit{keep free+src.cost() else fail 41;}"+
    "mark(x)?->{edit src.set(x);keep free->?;}left()=free;}"+
    "main=Meter(50,Outer(Wide(1,2))).mark(5)?.left();"
  return [
    [role+"main=quote(Cost(Wide(2,2)))?;",42],
    [role+"main=quote(Cost(Unit(5)))?;",49],
    [role+"main=quote(Cost(Grade(2,false)))?;",42],
    [role+"main=quote(Cost(Grade(2,true)))?;",46],
    [role+"main=quote(Cost(Wide(1,11)))?;",43],
    [credit,42],
    [credit.replace("credit->y,free->?","free->?,credit->y"),42],
    [credit.replace("resize(8,10)","resize(8,53)"),71],
    [credit.replace("resize(8,10)?.left()","resize(8,10)?.total()"),60],
    [nested,42],
    [nested.replace("mark(5)","mark(27)"),41],
    [nested.replace("keep free+src.cost()","keep free+src.cost()*3"),26],
    [nested.replace("keep free+src.cost()","keep (free+src.cost())*3"),42]
  ]
}
function badChildren(){
  const body=(prefix,fields,expr,action="")=>prefix+
    "object Bad("+fields+"){edit{keep "+expr+" else fail 41;}change()?->{"+action+"}}main=0;"
  return [
    body(unit,"a:Unit,b:Unit","a.n"),
    body(unit,"a:Unit,b:Unit","a.set()"),
    body(unit,"a:Unit,b:Unit","a.missing()"),
    body(unit,"a:Unit,b:Unit","a.get(1)"),
    body(unit,"a:Unit,b:Unit","sum(.get(1))"),
    body(unit,"a:Unit,b","sum(.get())"),
    body(unit,"a,b:Unit","sum(.get())"),
    body(unit,"a:Unit,b","b+a.get()","keep a->?;"),
    body(unit,"a:Unit,b","b+b+a.get()","keep b->?;"),
    body("record R(n);","a:R","a.get()"),
    body("object Flag(n){get()=true;}","a:Flag","a.get()"),
    body("object Flag(n){get()=true;}","a:Flag","sum(.get())"),
    body("object Flag(n){get()?=n;}","a:Flag","a.get()"),
    body("object Flag(n){get(v)=n+v;}","a:Flag","a.get()"),
    body(unit+"object Flag(n){get(v)=n+v;}","a:Unit,b:Flag","sum(.get())")
  ]
}

function groupCases() {
  const pocket="object P(n){get()=n;add(k)->{n->n+k;}take(k)->{n->n-k;}}"
  const reserve="object Q(a,b){get()=a+b;add(k)->{a->a+k;}}"
  const group=(prefix,law,value=3)=>pocket+reserve+prefix+
    "main={payer:=P(20);shop:=Q(9,10);fee:=P(3);other=P(0xffffffff);"+
    "edit payer.take(5),shop.add("+value+"),fee.add(2){keep "+law+" else fail 43;}"+
    " catch e=>{print payer.get();print shop.get();print fee.get();e;}"+
    "payer.get()+shop.get()+fee.get();}"
  const sum="sum(.get())"
  const named="rule sum(a,b)=a+b;"
  return [
    [group("",sum),42],[group("",sum,4),43,"20\n19\n3\n"],
    [group("","sum // all\n ( // observations\n .get ( ) )"),42],
    [group("","("+sum+"+9)^11"),42],
    [group(named,"sum(sum(.get()),0)"),42],
    [group(named,"sum(payer.get(),shop.get())+fee.get()"),42],
    [group("rule packed(x,y)=x*4+y;","packed(7,sum(.get()))"),42],
    [group("rule packed(x,y)=x*4+y;","packed(7,sum(.get()))",4),43,"20\n19\n3\n"],
    [group("","sum(.get())+sum(.get())"),42],
    [group("","sum(.get())+0xffffffff"),43,"20\n19\n3\n"],
    [pocket+"main={sum:=P(40);fee:=P(2);edit sum.add(1),fee.take(1){"+
      "keep sum.get()+fee.get() else fail 1;keep sum(.get()) else fail 2;}?;sum.get()+fee.get();}",42],
    [pocket+"main={a:=P(0xffffffff);b:=P(1);edit a.add(0),b.add(0){"+
      "keep sum(.get()) else fail 42;}?;0;}",42],
    [pocket+"main={a:=P(42);edit a.add(0){keep sum(.get()) else fail 1;}?;a.get();}",42],
    [pocket+"list p[3]:P;main={p[]->P(20);p[]->P(10);p[]->P(12);"+
      "edit p[0].take(7),p[1].add(4),p[2].add(3) as fee{"+
      "keep sum(.get()) else fail 1;fee.get()!=15=>fail 2;}?;"+
      "p[0].get()+p[1].get()+p[2].get();}",42],
    [pocket+"list p[3]:P;main={p[]->P(20);p[]->P(10);p[]->P(12);"+
      "edit p[0].take(7),p[1].add(4),p[2].add(4){keep sum(.get()) else fail 43;}"+
      " catch code=>{print p[0].get();print p[1].get();print p[2].get();code;}0;}",43,"20\n10\n12\n"],
    [pocket+"object N(p:P,q:P){total()=p.get()+q.get();step()?->{"+
      "edit p.take(2),q.add(2){keep sum(.get()) else fail 12;}?;}}"+
      "main=N(P(25),P(17)).step()?.total();",42],
    [pocket+"buffer slots[1]:P;main={a:=P(22);slots[0]->P(20);"+
      "edit a.take(2),slots[0].add(2){keep sum(.get()) else fail 1;}?;"+
      "slots[0].get()+a.get();}",42]
  ]
}

function invalidGroups() {
  const items=["get()=true;","value()=x;","get(n)=n;","get()?=x;","get()->{}","get()=self;"]
  return [
    ...items.map(method=>cell+"object Other(x){"+method+"inc()->{x->x+1;}}"+
      "main={a:=Cell(1);b:=Other(2);edit a.add(1),b.inc(){keep sum(.get()) else fail 6;}?;0;}"),
    ...["sum(.get)","sum(.get(1))","sum(.get(),.get())","sum(.n)","sum(.set())",
        "sum(.get().get())","sum(.get()"].map(law=>cell+
      "main={a:=Cell(1);edit a.add(1){keep "+law+" else fail 6;}?;0;}"),
    cell+"main={a:=Cell(0);keep sum(.get()) else 41;0;}",
    cell+"main=sum(.get());"
  ]
}

// A proposal can feed later participants without exposing a mutable
// receiver or redirecting ordinary names before the checks.
function dependentCases() {
  const start=cell+"main={a:=Cell(20);b:=Cell(2);"
  const rows=cell+"buffer r[3]:Cell;"
  const fixed=rows+"main={r[0]->Cell(20);r[1]->Cell(2);"
  const step="edit a.add(2) as x,b.set("
  const pairStep=pair+"main={a:=Pair(20,22);b:=Pair(0,0);"
  const linked=wallet+"main={from:=Wallet(60);to:=Wallet(30);"+
    "edit from.take(12) as debit,to.add(before(debit).get()-debit.get()) as credit{"+
    "keep debit.get()+credit.get() else fail 55;}?;to.get();}"
  const role=rates+"main={a:=Price(Rate(10,3));b:=Price(Fixed(20));"+
    "edit a.raise(3) as next,b.raise(next.cost(3))?;b.cost(0);}"
  const guarded=wallet+"main={a:=Wallet(50);b:=Wallet(99);"+
    "e={edit a.take(5) as paid,b.add(before(paid).get()-paid.get()) catch err=>err;0;};"+
    "print a.get();print b.get();e;}"
  const separate=cell+"buffer r[3]:Cell;go(edit a:[Cell],i)={"+
    "edit a[i].add(2) as x,a[x.get()-before(x).get()].set(before(x).get()+x.get());"+
    "a[2].get();}main={r[0]->Cell(20);go(edit r,0);}"
  const chained=cell+"main={a:=Cell(10);b:=Cell(12);c:=Cell(0);"+
    "edit a.add(3).add(5) as x,b.add(x.get()) as y,c.set(y.get()+before(y).get());c.get();}"
  const routed=rows+"main={i=read;r[0]->Cell(20);r[1]->Cell(2);"+
    "edit r[i].add(2) as x,r[x.get()-before(x).get()].set(before(x).get()+x.get());r[2].get();}"
  const bundle=cell+"object Duo(a:Cell,b:Cell){get()=a.get()+b.get();"+
    "move(n)->{edit a.add(n) as first,b.add(first.get()-before(first).get());}}"+
    "main=Duo(Cell(18),Cell(20)).move(2).get();"
  const words=Array.from({length:126},(_,i)=>"p"+i)
  // One 126-word proposal and one local fill the entire frame. Naming
  // that staged value must not consume a new word or a second payload.
  const full=cell+"object Wide("+words+"){get()=p125;step()->{p125->p125+1;}}"+
    "buffer r[1]:Wide;main={b:=Cell(41);edit r[0].step() as x,b.add(x.get());b.get();}"
  return [
    [start+step+"a.get()+x.get());b.get();}",42],
    [start+step+"before(x).get()+x.get());b.get();}",42],
    [start+step+"before(x).get()+x.get()) as y{y.get()!=42=>fail 51;}?;b.get();}",42],
    [start+step+"before(x).get()).add(x.get());x=2;b.get();}",42],
    [start+step+"x.get());edit a.add(1) as x,b.add(before(x).get()-2);b.get();}",42],
    [start+step+"x.get()+before(x).get()){b.get()<a.get()=>fail 1;}?;b.get();}",42],
    [start+"edit a.set(b.get()),b.set(a.get());a.get()+2*b.get();}",42],
    [fixed+"edit r[0].add(2) as x,r[1].set(before(x).get()+x.get());r[1].get();}",42],
    [fixed+"edit r[0].add(2) as x,r[1].add(x.get()).add(before(x).get());r[1].get();}",44],
    [fixed.replace("buffer r[3]","list r[3]").replace("r[0]","r[]").replace("r[1]","r[]")+
      "edit r[0].add(2) as x,r[1].add(before(x).get()+x.get());r[1].get();}",44],
    [pairStep+"edit a.flip() as x,b.flip(){x.left()!=before(x).right()=>fail 5;}?;a.left()+a.right();}",42],
    [cell+pair+"main={a:=Pair(20,22);b:=Cell(0);edit a.flip() as x,b.set(x.left()+before(x).left());b.get();}",42],
    [cell+"sumOf(v:Cell) pure=v.get();"+start.slice(cell.length)+step+"sumOf(x)+sumOf(before(x)));b.get();}",42],
    [linked,42],[role,42],[guarded,42,"50\n99\n"],[separate,42],[chained,42],[bundle,42],[full,42],
    [routed,42,"",[0]],[routed,6,"",[1]],
    [wallet+"main={a:=Wallet(1);b:=Wallet(0);edit a.take(5) as paid,b.add(paid.get()/0)?;0;}",41],
    [wallet+"main={a:=Wallet(1);b:=Wallet(0);c:=Wallet(0);"+
      "edit a.take(1) as x,b.take(x.get()+1) as y,c.add(y.get()/0)?;0;}",41],
    [wallet+"main={a:=Wallet(1);b:=Wallet(0);edit a.take(5) as paid,b.add(paid.get()) catch paid=>paid;0;}",41],
    [cell+"before(v:Cell) pure=v.get();"+start.slice(cell.length)+step+"before(x)+a.get());b.get();}",42]
  ]
}

function badDependentCases() {
  const h=cell+"main={a:=Cell(1);b:=Cell(2);edit "
  return [
    h+"a.add(1) as x,x.add(1);0;}",
    h+"a.add(1) as x,b.set(x.n);0;}",
    h+"a.add(1) as x,b.set(x.get());x.get();}",
    h+"a.add(1) as x,b.set(before(a).get());0;}",
    h+"a.add(1) as x,b.set(before(b).get());0;}",
    h+"a.add(1) as x,b.set(before(x).n);0;}",
    h+"a.add(1) as x,b.set(before(x,x).get());0;}",
    h+"a.add(1) as x,b.add(x.get()+read);0;}",
    h+"a.add(1) as b,b.set(1);0;}",
    h+"a.add(x.get()) as x,b.set(1);0;}",
    h+"a.add(1) as x,b.add(y.get()) as y{true=>fail 1;}?;0;}",
    h+"a.add(1) as x,b.add(x.get()) as x{true=>fail 1;}?;0;}",
    h+"a.add(1) as x,b.add(x);0;}",
    h+"a.add(1) as x,a.add(x.get());0;}",
    wallet+"main={a:=Wallet(1);b:=Wallet(2);edit a.take(2) as x,b.add(x.get()) catch e=>x.get();0;}",
    cell+"object Duo(a:Cell,b:Cell){step()->{edit a.add(1) as self,b.add(self.get());}}main=0;"
  ]
}

function beforeCases() {
  const progress="object Progress(done){edit{done<before(done)=>fail 41;done-before(done)>10=>fail 42;}"+
    "get()=done;set(n)?->{done->n;}early(n)?->{n>0=>Progress(n);done->0;}}"
  const pool="object Pool(free,held){edit{keep free+held else fail 41;before(free)<3=>fail 42;}"+
    "left()=free;take(n)?->{keep held->held+n,free->?;}}"
  const repeated="object Mix(a,b){edit{before(a)<a=>fail 44;keep a+b else fail 45;"+
    "before(a)-a>9=>fail 46;}set(n)?->{keep b->n,a->?;}x()=a;}"
  const flag="object Flag(on:bool){edit{before(on) and !on=>fail 42;}set(k:bool)?->{on->k;}"+
    "value()=on;}"
  const inner="record Point(x,y);object Move(p:Point){edit{p.y<before(p).y=>fail 42;}"+
    "move(n)?->{p.y->n;}get()=p.y;}"
  const nested="object Outer(c:Cell){edit{c.get()<before(c).get()=>fail 42;}"+
    "change(n)?->{edit c.set(n);}value()=c.get();}"
  const book=cell+"buffer rows[2]:Cell;"
  const named="main={x:=Cell(60);y:=Cell(30);edit x.add(2) as a,y.add(4) as b{"+
    "a.get()-before(a).get()!=2=>fail 61;b.get()-before(b).get()!=4=>fail 62;}?;x.get()-y.get();}"
  const readRows=book+"check(edit v:[Cell],i)?={edit v[i].add(2) as x{"+
    "before(x).get()+2!=x.get()=>fail 47;}?;v[i].get();}"
  const mixed=book+"run(i)?={edit rows[i].add(7) as left,rows[1].set(0) as right{"+
    "keep sum(.get()) else fail 43;before(left).get()!=35 or before(right).get()!=7=>fail 44;}?;rows[i].get();}"
  const cases=[
    [progress+"main=Progress(30).set(35)?.get();",35],
    [progress+"main=Progress(30).set(29)?.get();",41],
    [progress+"main=Progress(30).set(41)?.get();",42],
    [progress+"main=Progress(30).early(19)?.get();",41],
    [progress+"main=Progress(30).set(40)?.set(50)?.get();",50],
    [progress+"main={p:=Progress(30);r={edit p.set(40).set(39) catch e=>e;0;};print r;p.get();}",30,"41\n"],
    [pool+"main=Pool(3,1).take(2)?.left();",1],
    [pool+"main=Pool(2,1).take(1)?.left();",42],
    [repeated+"main=Mix(50,0).set(8)?.x();",42],
    [repeated+"main=Mix(50,0).set(10)?.x();",46],
    [flag+"main={Flag(false).set(true)?.value()=>42;0;}",42],
    [flag+"main={v:=Flag(true);edit v.set(false)?;0;}",42],
    [inner+"main=Move(Point(1,33)).move(42)?.get();",42],
    [inner+"main=Move(Point(1,50)).move(22)?.get();",42],
    [cell+nested+"main=Outer(Cell(50)).change(20)?.value();",42],
    [cell+nested+"main=Outer(Cell(0)).change(42)?.value();",42],
    [cell+named,28],
    [book+"main={rows[1]->Cell(40);edit rows[1].add(2) as goal{"+
     "goal.get()-before(goal).get()!=2=>fail 52;}?;rows[1].get();}",42],
    [readRows+"main={rows[1]->Cell(40);check(edit rows[1..2],0)?;}",42],
    [mixed+"main={rows[0]->Cell(35);rows[1]->Cell(7);run(0)?;}",42],
    [cell+"main={p:=Cell(42);edit p.add(3){p.get()>44=>fail before(p).get();}?;0;}",42],
    ["object B(n){edit{n>99=>fail before(n);}set(k)?->{n->k;}get()=n;}main=B(42).set(100)?.get();",42],
    ["before(n) pure=n+1;object B(k){edit{before(k)>42=>fail 47;}set(n)?->{k->n;}get()=k;}"+
     "main=B(42).set(42)?.get();",47],
    ["object B(before){edit{before>41=>fail 42;}set(n)?->{before->n;}get()=before;}"+
     "main=B(30).set(41)?.get();",41],
    ["before(n)=n+1;main=before(41);",42]
  ]
  // Mentioning the same original word repeatedly must use just one slot.
  const keys=Array.from({length:126},(_,i)=>"k"+i)
  cases.push(["object Wide("+keys+"){edit{before(k0)>k0 or before(k0)>k0 or before(k0)>k0=>fail 55;}"+
    "grow()?->{k0->k0+1;}first()=k0;}main=Wide("+keys.map(()=>41)+").grow()?.first();",42])
  return cases
}
function badBefore() {
  const wide=Array.from({length:127},(_,i)=>"k"+i)
  return [
    "object W("+wide+"){edit{before(k0)>k0=>fail 55;}get()=k0;}main=0;",
    "object A(n){edit{before(m)>0=>fail 3;}get()=n;}main=0;",
    "x=8;object A(n){edit{before(x)>0=>fail 3;}get()=n;}main=0;",
    "object A(n){edit{before(n+1)>0=>fail 3;}get()=n;}main=0;",
    "object A(n){edit{before(n,n)>0=>fail 3;}get()=n;}main=0;",
    "object A(n){edit{before(n)=>fail 3;}get()=n;}main=0;",
    "object A(n){edit{before(n)>1=>fail 3;}step()?->{keep n->?;}}main=0;",
    "object A(n,m){edit{before(n)>1=>fail 3;keep m+m else fail 4;}step()?->{keep n->?;}}main=0;",
    "object A(n,m){edit{before(n)>1=>fail 3;keep n+n else fail 4;}step()?->{keep n->?;}}main=0;",
    "object A(n){change(k)->{n->before(n)+k;}}main=0;",
    cell+"main={a:=Cell(1);b=Cell(2);edit a.add(2){before(b).get()>0=>fail 4;}?;0;}",
    cell+"main={a:=Cell(1);edit a.add(2) as new{before(a).get()>0=>fail 4;}?;0;}",
    cell+"main={a:=Cell(1);edit a.add(2){before(a).n>0=>fail 4;}?;0;}",
    cell+"buffer rows[1]:Cell;main={edit rows[0].add(2){before(rows).get()>0=>fail 4;}?;0;}"
  ]
}

const valid=[
  ...dependentCases(),...beforeCases(),...childCases(),
  ...validEquations(),...equationCases(),...pureUpdates(),...lawWidths().valid,...lawCases(),...fieldCases(),...groupCases(),
  ...updateCases(),
  ...contractCases(),...compositionCases(),...wideComposite().valid,
  [fixedRow,42],
  [selectPrice+"main=choose(read).value();",42,"",[1]],
  [selectPrice+"main=choose(read).value();",42,"",[0]],
  [selectPrice+"main=choose(read).fallback(read);",42,"",[1,42]],
  [selectPrice+"main=choose(read).fee()+read;",43,"",[1,1]],
  [uniform+"buffer items[1]:Price;main={items[0]->Price(Meter(42,7));items[0].value();}",42],
  ["object A(x){v()=x;}object B(y,x){v()=x;}role R=A|B;"+
   "select(n)={n==1=>R(B(5,42));R(A(1));}main=select(read).v();",42,"",[1]],
  ["object A(x){v()=1;}object B(y,x){v()=42;}role R=A|B;"+
   "select(n)={n==1=>R(B(5,2));R(A(1));}main=select(read).v();",42,"",[1]],
  [pair+"create()={write 65;Pair(42,5);}main=create().left();",42,"A"],
  [pair+"create()=Pair(42,read);main=create().left()+read;",43,"",[55,1]],
  [cell+"main=Cell(40).add(2).get();",42],
  [cell+"main={c:=Cell(40);d=c.add(2);print c.get();print d.get();c.get()+2;}",42,"40\n42\n"],
  [cell+"main={c:=Cell(40);edit c.add(1).add(1);c.get();}",42],
  [cell+"main={a:=Cell(2);b:=Cell(40);edit a.set(b.get()),b.set(a.get());print a.get();b.get();}",2,"40\n"],
  [pair+"main=Pair(2,42).flip().left();",42],
  [pair+"main={p:=Pair(1,42);edit p.flip();print p.right();p.left();}",42,"1\n"],
  [cell+"main={c:=Cell(0);each i<7{edit c.add(6);}c.get();}",42],
  ["object Gate(open:bool,n){allowed()=open;toggle()->{open->!open;}"+
   "value()={self.allowed()=>n;0;}}main=Gate(false,42).toggle().value();",42],
  ["object V(x,y){sum()=x+y;twice()=self.sum()*2;}main=V(20,1).twice();",42],
  ["object V(x){probe(n)={n==0=>x;next n-1;}}main=V(42).probe(2000);",42],
  ["record P(a,b);object V(x){probe(p:P)={p.a==0=>x+p.b;next P(p.a-1,p.b+1);}}"+
   "main=V(22).probe(P(15,5));",42],
  ['object V(x){sum(bytes:[u8]) [i=0,s=x]={i==bytes.size=>s;next i+1,s+bytes[i];}}'+
   'main=V(9).sum("!");',42],
  ["object V(x){len(bytes:[u8])={bytes.size==0=>x;next bytes[1..bytes.size];}}"+
   'main=V(42).len("abc");',42],
  ["record Point(x,y);object V(a,b){point()=Point(a,b);}main=V(2,42).point().y;",42],
  ["object V(a,b){sum()=a+b;nextOne()=V(a,b+1);}main=V(1,40).nextOne().sum();",42],
  ["scale(x,n) pure noalloc=x*n;object Box(n){scaled(k)=scale(n,k);}main noalloc=Box(7).scaled(6);",42],
  ["module Math{"+cell+"}main=Math.Cell(40).add(2).get();",42],
  ["module M{"+cell+"}module N{"+cell+"}main=M.Cell(20).get()+N.Cell(22).get();",42],
  [cell+"object Other(x,y){get()=x*y;}module Read[T]{value(v:T)=v.get();}"+
   "use Read[Cell] as A;use Read[Other] as B;main=A.value(Cell(2))+B.value(Other(4,10));",42],
  [wallet+"main={w:=Wallet(10);print (w.take(12) catch e=>Wallet(e)).get();w.get();}",10,"41\n"],
  [wallet+"main={a:=Wallet(9);edit a.take(4).take(6) catch e=>{print e;a.get();}99;}",9,"41\n"],
  [wallet+"main={a:=Wallet(40);edit a.add(2)?;a.get();}",42],
  [wallet+"main={a:=Wallet(60);b:=Wallet(95);r={edit a.take(9),b.add(9) catch e=>e;0;};"+
   "print r;print a.get();b.get();}",95,"42\n60\n"],
  [wallet+"main={a:=Wallet(1);b:=Wallet(5);edit a.take(3),b.add(1/0) catch e=>e;0;}",41],
  [wallet+"main={a:=Wallet(12);b:=Wallet(95);edit a.zero(),b.add(6) catch e=>a.get();0;}",12],
  [wallet+"main={a:=Wallet(12);b:=Wallet(95);edit a.take(2),b.zero()?;a.get()+b.get();}",10],
  [wallet+"main={a:=Wallet(1);b:=Wallet(95);r={edit a.take(9),b.add(9) catch e=>{"+
   "edit b.take(99) catch f=>e+f;0;}0;};r;}",82],
  [wallet+"mark(n)={write n;0;}work()?={defer mark(65);w:=Wallet(1);edit w.take(2)?;0;}"+
   "main=work() catch e=>e;",41,"A"],
  [cell+"buffer c[2]:Cell; main={edit c[0].set(42),c[1].set(9);c[0].get();}",42],
  [cell+"list c[3]:Cell;main={c[]->Cell(40);edit c[0].add(2);c[0].get();}",42],
  [cell+"buffer c[3]:Cell;inc(edit rows:[Cell])={edit rows[0].add(42);0;}"+
   "main={do inc(edit c[1..2]);c[1].get();}",42],
  [cell+"buffer c[2]:Cell;main={x=c;print x[0].get();edit c[0].add(42);c[0].get();}",42,"0\n"],
  [rates+"main=Price(Fixed(42)).cost(1);",42],
  [rates+"main=Price(Rate(12,3)).cost(10);",42],
  [rates+"main=Price(Rate(12,3)).raise(3)?.cost(9);",42],
  [rates+"main=Price(Fixed(35)).raise(7)?.cost(1);",42],
  [rates+"main=Price(Rate(10,3)).raise(1)?.raise(1)?.cost(10);",42],
  [rates+"main=Price(Rate(10,3)).raise(15)?.cost(1/0);",11],
  [rates+"main=(Price(Rate(10,3)).raise(25) catch e=>Price(Fixed(42))).cost(7);",42],
  [rates+"main=(Price(Fixed(95)).raise(17) catch e=>Price(Rate(2,4))).cost(10);",42],
  [rates+"main=(Price(Rate(10,4)).raise(4) catch e=>Price(Fixed(9))).cost(7);",42],
  [rates+"main=Price(Rate(read,read)).cost(read);",42,"",[12,3,10]],
  [rates+"main=Price(Fixed(read)).cost(read)+read;",42,"",[40,99,2]],
  [rates+"main=Price(Rate(20,1)).cost(Price(Fixed(22)).cost(10));",42],
  [rates+"main=Price(Fixed(40)).raise(Price(Rate(1,1)).cost(1))?.cost(0);",42],
  [rates+"select(n)={n==0=>Price(Fixed(42));Price(Rate(2,4));}main=select(read).cost(10);",42,"",[1]],
  [rates+"choose()?=Price(Rate(12,3)).raise(3)?;main=choose()?.cost(9);",42],
  ["object A(x){f(n)=x-n;}object B(a,b){f(n)=a+n-b;}role R=A|B;main=R(B(40,1)).f(3);",42],
  ["object A(x){f(n)=x-n;}object B(a,b){f(n)=a+(n-b);}role R=A|B;main=R(B(40,1)).f(3);",42],
  ["object A(x){f(v:bool)={v=>x;0;}}object B(x,y){f(v:bool)={v=>x+y;0;}}"+
   "role R=A|B;main=R(B(2,40)).f(true);",42],
  [rates+"main={x:=Price(Rate(5,3));edit x.raise(7)?;x.cost(10);}",42],
  [rates+"main={x:=Price(Fixed(41));edit x.raise(1)?;x.cost(10);}",42],
  [rates+"main={p=Price(Rate(10,2));print (p.raise(30) catch e=>Price(Fixed(e))).cost(10);p.cost(16);}",42,"11\n"],
  [rates+"main={p:=Price(Fixed(20));q:=Price(Rate(5,3));edit p.raise(5),q.raise(30) catch e=>"+
   "{print p.cost(1);print q.cost(1);e;}0;}",11,"20\n8\n"],
  [rates+"choose(n)={n==0=>Price(Fixed(12));Price(Rate(3,2));}main=choose(0).cost(0)+choose(1).cost(12);",39],
  ["object A(n){f(v:bool)={v=>n;0;}}object B(a,b){f(v:bool)={v=>a+b;1;}}"+
   "role R=A|B;main=R(B(20,22)).f(true);",42],
  ["object A(n){f(s:[u8])=s.size+n;}object B(a,b){f(s:[u8])=s.size+a+b;}"+
   'role R=A|B;main=R(B(19,20)).f("abc");',42],
  ["object A(x){f()=x;}object B(x,y){f()=x+y;}object C(y){f()=y*2;}"+
   "role R=A|B|C;main=R(C(21)).f();",42],
  ["object A(x){plus()=A(x+1);get()=x;}object B(y,z){plus()=B(y+1,z);get()=y+z;}"+
   "role R=A|B;main=R(B(10,31)).plus().get();",42],
  ["object A(x){f()=x;}object B(a,b){f()=a+b;}module Math{role R=A|B;}main=Math.R(B(40,2)).f();",42],
  // Propagation inside a later argument must skip staged proposals
  // while preserving real deferred cleanup calls.
  ["value()? pure={true=>fail 7;42;}object Cell(n){get()=n;set(v)->{n->v;}add(k)->{n->n+k;}}main={a:=Cell(1);b:=Cell(2);edit a.add(1),b.add(value()?);a.get();}",7,""],
  ["value()? pure={true=>fail 7;42;}object Cell(n){get()=n;set(v)->{n->v;}add(k)->{n->n+k;}}main={a:=Cell(1);b:=Cell(2);edit a.add(1),b.add(value() catch e=>e);b.get();}",9,""],
  ["mark(n)={write n;0;}value()? pure={true=>fail 7;42;}object Cell(n){get()=n;set(v)->{n->v;}add(k)->{n->n+k;}}act()?={defer mark(65);a:=Cell(1);b:=Cell(2);edit a.add(1),b.add(value()?);a.get();}main=act() catch code=>code;",7,"A"],
  // A branch can bypass the final assignment. A borrowed receiver must
  // retain the original address computation and the complete bounds check.
  ["object A(n){get()=n;add(k)->{when k>0{n->n+k;}}}main=A(42).add(0).get();",42],
  ["object A(n){get()=n;add(k)->{when k>0{n->n+k;}}}main=A(0).add(42).get();",42],
  ["object A(a,b,c){first()=a;last()=c;flip()->{a->b,b->c,c->a;}}main={v=A(10,32,0).flip();v.first()+v.last();}",42],
  ["object A(a,b,c){first()=a;last()=c;step(k)?->{k>42=>fail 4;a->b,b->a;}}main={v=A(31,22,20).step(1)?;v.first()+v.last();}",42],
  ["object A(a,b,c){tail()=c;}buffer items[2]:A;get(rows:[A])=rows[read].tail();main={items[1]->A(5,7,40);get(items)+read;}",42,"",[1,2]],
  ["object A(a,b,c){first()=a;second()=b;}buffer items[2]:A;get(rows:[A])=rows[0].first()+rows[0].second();main={items[1]->A(35,7,40);get(items[1..2]);}",42],
  ["object A(a,b,c){second()=b;flip()->{a->b,b->a;}}buffer items[2]:A;get(edit rows:[A])={edit rows[0].flip();rows[0].second();}main={items[1]->A(42,7,40);get(edit items[1..2]);}",42],
  ["object A(a,b,c){value()=c;step(k)->{when k>0{a->b,b->a;}c->c+k;}}main=A(4,5,40).step(2).value();",42],
  // Input and trap behavior cannot be discarded while simplifying a projection.
  [pair+"main=Pair(read,read).right();",42,"",[5,42]],
  [pair+"main=Pair(read,read).left()+read;",42,"",[40,35,2]],
  [cell+"main=Cell(read).add(read).get();",42,"",[36,6]],
  ["g(x,y)=x;f(n)={write n;n;}main=g(f(42),f(43));",42,"*+"]
]

const invalid=[
  ...badDependentCases(),...badBefore(),...badChildren(),
  ...invalidEquations(),...badEquations(),...badPureUpdates(),...lawWidths().invalid,...badLaws(),...invalidGroups(),...badContracts(),...wideComposite().invalid,
  "object Recursive(child:Recursive){get()=0;}main=0;",
  "module M{object Recursive(child:Recursive){get()=0;}}main=0;",
  "object Unknown(v:External){get()=0;}main=0;",
  "object A(n){get()=n;}record R(child:A);main=0;",
  "object A(n){get()=n;}object B(a:A){get()=a.get();}main=B(42).get();",
  "object A(n){get()=n;}object B(a:A){get()=a.n;}main=0;",
  "object A(n){get()=n;}object B(a:A){get()=a.get();}main=B(A(42)).a.get();",
  "object A(n){get()=n;inc()->{n->n+1;}}object B(a:A){get()={edit a.inc();a.get();}}main=0;",
  "object A(a,b){get()=a;}object B(a,b){get()=b;}object C(k:A){get()=k.get();}main=C(B(1,2)).get();",
  "object A(a,b){get()=a;}object B(a,b){get()=b;}object C(k:A){set()->{k->B(1,2);}}main=0;",
  "object A(n){get()=n;}object B(a:A,a){get()=a.get();}main=0;",
  "object A(n){get()=n;}object B(a:A){get()=a.get();}object C(b:B){get()=b.get();}main=C(A(42)).get();",
  "object A(k:[u8]){get()=k.size;}main=0;",
  "object A(n){}main=0;",
  "object A(n,n){f()=n;}main=0;",
  "object A(self){f()=1;}main=0;",
  "object A(n){f(self)=self;}main=0;",
  "object A(n){f()=n;f()=n;}main=0;",
  "object A(n){f()={n->0;n;}}main=0;",
  "object A(n){f(n)=n;}main=0;",
  "object A(n){f()->{n->false;}}main=0;",
  "object A(n){f()->{fail 5;}}main=0;",
  "object A(n){f()->{n;}}main=0;",
  "object A(n){f()=read;}main=0;",
  "object A(n){f()={write n;n;}}main=0;",
  "object A(n){f()={print n;n;}}main=0;",
  "object A(n){f()=tcp.port(n);}main=0;",
  "object A(n){f(edit span:[u8])=n;}main=0;",
  "buffer b[4];object A(n){f()->{b[0]->n;}}main=0;",
  "buffer b[4];object A(n){f()=b[0];}main=0;",
  "noisy(n)={print n;n;}object A(n){f()=noisy(n);}main=0;",
  "bad() pure=read;main=0;",
  "f()=read;bad() pure=f();main=0;",
  "bad() pure=f();f()=read;main=0;",
  "log()=0;object A(n){f()={defer log();n;}}main=0;",
  "object A(n){f()={stop n;}}main=0;",
  "object A(n){f()=n;}object B(n){f()=n;}use(v:A)=v.f();main=use(B(2));",
  cell+"main=Cell(42).n;",
  cell+"main={c:=Cell(1);c.n->4;c.get();}",
  cell+"main=Cell(1).missing();",
  cell+"main=Cell.get(1);",
  cell+"main=Cell(1).get(1);",
  cell+"main=Cell(1).add(false).get();",
  cell+"main={c=Cell(1);edit c.add(2);0;}",
  cell+"main={c:=Cell(1);edit c.get();0;}",
  cell+"main={c:=Cell(1);edit c.get(1);0;}",
  cell+"main={c:=Cell(1);edit c.add(1),c.add(2);0;}",
  cell+"main={c:=Cell(1);edit c.add(2)?;0;}",
  cell+"main={c:=Cell(1);edit c.add(read);0;}",
  cell+"get(n)={print n;n;}main={c:=Cell(1);edit c.add(get(1));0;}",
  cell+"main={c:=Cell(1);edit c.add(2).get();0;}",
  cell+"f(c:Cell)={edit c.add(2);c.get();}main=f(Cell(1));",
  cell+"buffer v[1]:Cell;main=v[0].n;",
  cell+"buffer v[1]:Cell;main={x=v;edit v[0].add(2);x[0].get();}",
  cell+"buffer v[1]:Cell;main={x=v;edit x[0].add(2);0;}",
  cell+"buffer v[1]:Cell;main={each c in v{edit v[0].add(1);}0;}",
  cell+"buffer v[1]:Cell;main={edit v[0..1].add(2);0;}",
  cell+"snapshot v[1]:Cell;main={edit v[0].add(2);0;}",
  wallet+"main={w:=Wallet(1);edit w.add(1);0;}",
  wallet+"main=Wallet(1).add(2).get();",
  wallet+"f()={w:=Wallet(1);edit w.add(1)?;w.get();}main=f();",
  wallet+"main=Wallet(1).add(1) catch code=>99;",
  rates+"main=Price(Rate(1,2)).unit();",
  rates+"main=Price(2).cost(1);",
  rates+cell+"main=Price(Cell(2)).cost(1);",
  rates+"main=Price(Fixed(2)).raise(1).cost(1);",
  rates+"main={p:=Price(Fixed(1));edit p.cost(1);0;}",
  rates+"main=Price(Price(Fixed(1))).cost(1);",
  cell+"role Bad=Cell|Cell;main=0;",
  cell+"role Bad=Cell;main=0;",
  cell+"record Rec(n);role Bad=Cell|Rec;main=0;",
  cell+"object X(n){only()=n;}role Bad=Cell|X;main=0;",
  "object A(n){f()=n;}object B(n){f()?=n;}role Bad=A|B;main=0;",
  "object A(n){f(k)=k;}object B(n){f(k:bool)=n;}role Bad=A|B;main=0;",
  "object A(n){f()=n;}object B(n){f()=true;}role Bad=A|B;main=0;",
  "object A(n){f()->{}}object B(n){f()=self;}role Bad=A|B;main=0;",
  "object A(n){f(k)=k;}object B(n){f()=n;}role Bad=A|B;main=0;"
]

// Use a mutable slice so both the static bounds and the caller-visible
// storage survive a failed proposal. The direct transition writes its
// private state before signalling failure, exercising actual rollback.
const bank=wallet+"buffer rows[2]:Wallet;"+
  "transfer(edit data:[Wallet],x,y,k)?={edit data[x].take(k),data[y].add(k)?;0;}"+
  "main={a=read;b=read;n=read;rows[0]->Wallet(a);rows[1]->Wallet(b);"+
  "result=transfer(edit rows,0,1,n) catch e=>e;"+
  "write rows[0].get();write rows[1].get();result;}"
const conserved=wallet+"buffer accounts[2]:Wallet;"+
  "move(edit rows:[Wallet],n,k)?={edit rows[0].take(n) as payer,rows[1].add(k) as shop{"+
  "keep payer.get()+shop.get() else fail 43;shop.get()>90=>fail 44;}?;0;}"+
  "main={a=read;b=read;n=read;k=read;accounts[0]->Wallet(a);accounts[1]->Wallet(b);"+
  "r=move(edit accounts,n,k) catch e=>e;write accounts[0].get();write accounts[1].get();r;}"
const grouped=conserved.replace(" as payer","").replace("payer.get()+shop.get()","sum(.get())")
const checked=cell+"buffer rows[2]:Cell;"+
  "main={i=read;i==256=>rows[0].get()*100+rows[1].get();j=read;"+
  "rows[0]->Cell(31);rows[1]->Cell(44);"+
  "edit rows[i].add(3),rows[j].add(2);rows[0].get();}"
const collisions=[checked.replace("rows[i].","rows[0]."),checked.replace("rows[j].","rows[1]."),
  checked.replace("rows[i].","rows[1].").replace("rows[j].","rows[1].")]
const trappedCheck=cell+"buffer rows[2]:Cell;"+
  "main={n=read;n==256=>rows[0].get()*100+rows[1].get();"+
  "rows[0]->Cell(31);rows[1]->Cell(44);"+
  "edit rows[0].add(3) as a,rows[1].add(2) as b{a.get()>0=>fail b.get()/n;}?;0;}"
const trappedDependencies=[
  checked.replace("add(3),rows[j].add(2)","add(3) as a,rows[j].set(a.get()/j)"),
  checked.replace("add(3),rows[j].add(2)","add(3) as a,rows[a.get()-before(a).get()-j].add(2)")
]
const testSource=[
  ["reel","12\n24\n15\n36\n128\n52\n112\n12\n24\n"],
  ["capacity","50\n60\n43\n51\n43\n57\n"],
  ["pickup","3\n12\n43\n3\n0\n12\n0\n3\n0\n"],
  ["pipeline","85\n75\n44\n80\n90\n85\n15\n"],
  ["clip","12\n15\n128\n6\n41\n112\n8\n6\n"],
  ["budget","6\n10\n41\n42\n10\n94\n6\n"],
  ["accounts","42\n60\n95\n0\n55\n100\n"],
  ["warehouse","7\n10\n41\n10\n8\n1\n10\n"],
  ["quotes","12\n30\n42\n49\n"],
  ["checkout","8\n20\n42\n5\n3\n8\n"],
  ["settlement","43\n60\n30\n9\n44\n60\n30\n9\n0\n50\n39\n10\n"]
]
// Reuse the published Plan definition with two live values. Each operation
// records the status and both committed states, including after rejections.
function historyOfPlans(program, repeats=4) {
  const definition=program.slice(0,program.indexOf("main noalloc"))
  const code=definition+
    "main={left:=Plan(60,30,10);right:=Plan(30,60,10);n=read;each i<n{"+
    "op=read;a=read;b=read;c=read;code={"+
    "op==0=>{edit left.split(a,b,c) catch err=>err;0;}"+
    "op==1=>{edit right.grant(a) catch err=>err;0;}"+
    "op==2=>{edit left.grant(a),right.grant(b) catch err=>err;0;}"+
    "op==3=>{edit left.split(a,b,c).grant(3) catch err=>err;0;}"+
    "op==4=>{edit left.grant(a),right.grant(b){keep sum(.available()) else fail 44;} catch err=>err;0;}"+
    "op==5=>{edit right.split(a,b,c) catch err=>err;0;}"+
    "op==6=>{edit left.grant(a),right.split(a,b,c){right.available()<left.available()=>fail 45;} catch err=>err;0;}"+
    "edit left.split(a,b,c),right.split(c,b,a){keep sum(.assigned()) else fail 46;} catch err=>err;0;};"+
    "write code;write left.assigned();write left.available();write right.assigned();write right.available();}0;}"
  let seed=0x51a9
  const rand=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return (seed>>>9)%n}
  const cases=[],seen=new Set()
  for(let j=0;j<repeats;j++) {
    const input=[255],out=[]
    let l=10,r=10
    for(let i=0;i<255;i++) {
      const op=rand(8)
      let a=rand(15),b=rand(11),c=rand(31)
      if(op===0||op===3||op>=5) {
        if(op===7&&rand(2)){a=rand(l+r+1);c=l+r-a}
        else if(op!==6)a=rand(31)
        b=100-a-c+(rand(4)===0?1:0)
      }
      input.push(op,a,b,c)
      let x=l,y=r,err=0
      function split(){if(a+b+c!==100)err=41;else if(c<5)err=42;return c}
      function grant(n,z){if(n>z)err=43;else if(z-n<5)err=42;return z-n}
      switch(op){
        case 0:x=split();break
        case 1:y=grant(a,r);break
        case 2:case 4:x=grant(a,l);if(!err)y=grant(b,r)
          if(!err&&op===4&&x+y!==l+r)err=44
          break
        case 3:x=split();if(!err)x=grant(3,x);break
        case 5:y=split();break
        case 6:x=grant(a,l);if(!err)y=split();if(!err&&y<x)err=45;break
        case 7:x=split();y=a;if(!err&&y<5)err=42;if(!err&&x+y!==l+r)err=46;break
      }
      if(!err){l=x;r=y}
      seen.add(err)
      out.push(err,100-l,l,100-r,r)
    }
    cases.push([Buffer.from(input),0,Buffer.from(out)])
  }
  assert.deepEqual([...seen].sort(),[0,41,42,43,44,45,46])
  return {code,cases}
}

// The model uses integer remainders and the fixed end time of 160.
// It does not invoke the compiler's solver to establish expected results.
// Reuse the shipped pipeline. Rejections include both per-method
// and whole-report checks. Verify all outputs after every attempt.
// Each desk sees trials, successful purchases and rejections. Compare
// the proposal and the state left after each request with separate math.
function pickupHistory(text,repeats=4) {
  const code=text.slice(0,text.indexOf("main noalloc"))+
    "preview(d:Desk,n,u)?={trial=d.buy(n,u)?;write 0;write trial.left();"+
    "write trial.units();write trial.funds();0;}"+
    "main={groups=read;each i<groups{stock=read;cash=read;"+
    "d:=Desk(Stock(stock,0),Ticket(0,0),Wallet(cash));each j<17{"+
    "commit=read;want=read;p=read;price={p==255=>0xffff_ffff;p;};"+
    "status={commit==0=>preview(d,want,price) catch e=>e;"+
    "edit d.buy(want,price) catch e=>e;0;};"+
    "write status;write d.left();write d.units();write d.funds();}}0;}"
  let seed=0x5ea91
  function rand(n){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return (seed>>>8)%n}
  const cases=[],observed=new Set()
  let partial=0
  for(let k=0;k<repeats;k++) {
    const input=[15],out=[]
    for(let i=0;i<15;i++) {
      let stock=1+rand(254),funds=rand(256),units=0
      input.push(stock,funds)
      for(let j=0;j<17;j++) {
        const commit=j===0?0:j===16?1:rand(2)
        const want=j===16?255:j===0?stock:rand(25)
        const p=j===16?0:j===0?255:rand(8)===0?255:rand(13)
        input.push(commit,want,p)
        const count=Math.min(stock,want),cost=count*(p===255?0xffffffff:p)
        const error=count===0?41:cost>0xffffffff?42:cost>funds?43:0
        observed.add(error)
        if(!error) {
          if(commit) {
            stock-=count;funds-=cost;units=count
            if(count<want)partial++
          }else out.push(0,stock-count,count,funds-cost)
        }
        out.push(error,stock,units,funds)
      }
    }
    cases.push([Buffer.from(input),0,Buffer.from(out)])
  }
  assert(partial>0)
  assert.deepEqual(observed,new Set([0,41,42,43]))
  return {code,cases}
}

// Independently model 100 bytes of space. Compare the two private
// tracks separately, so a wrong split with the right sum also fails.
function capacityHistory(text,repeats=4) {
  const observe="first()=video.size();second()=audio.size();"
  const code=text.slice(0,text.indexOf("main noalloc")).replace("available() =",observe+"available() =")+
    "preview(c:Cache,x,y)?={v=c.resize(x,y)?;write 0;write v.available();"+
    "write v.first();write v.second();0;}"+
    "main={c:=Cache(60,Track(6,5),Track(5,2));n=read;each i<n{"+
    "commit=read;u=read;v=read;a={u==255=>0xffff_ffff;u;};b={v==255=>0xffff_ffff;v;};"+
    "status={commit==0=>preview(c,a,b) catch e=>e;edit c.resize(a,b) catch e=>e;0;};"+
    "write status;write c.available();write c.first();write c.second();}0;}"
  let state=0x933501
  function rand(n){state=(Math.imul(state,1664525)+1013904223)>>>0;return (state>>>8)%n}
  const cases=[],seen=new Set()
  for(let k=0;k<repeats;k++) {
    const input=[255],out=[]
    let x=30,y=10
    for(let i=0;i<255;i++) {
      const commit=rand(2)
      const a=i%19===1?255:i%16===3?20:rand(22)
      const b=i%19===2?255:i%16===3?0:rand(37)
      input.push(commit,a,b)
      const video=(a===255?0xffffffff:a)*5,audio=(b===255?0xffffffff:b)*2
      const free=100-video-audio
      const status=video>0xffffffff||audio>0xffffffff?52:free<0?51:0
      seen.add(status+":"+commit)
      if(!status) {
        if(commit){x=video;y=audio}
        else out.push(0,free,video,audio)
      }
      out.push(status,100-x-y,x,y)
    }
    cases.push([Buffer.from(input),0,Buffer.from(out)])
  }
  assert.equal(seen.size,6)
  return {code,cases}
}

function historyOfReports(text,repeats=4) {
  const definition=text.slice(0,text.indexOf("main noalloc"))
  const code=definition+
    "main={job:=Pipeline(Progress(0,100),Progress(0,100));n=read;each i<n{"+
    "a=read;b=read;status={edit job.report(a,b) catch e=>e;0;};"+
    "write status;write job.ready();write job.sent();write job.remaining();}0;}"
  let seed=0x6b0457
  function rand(n){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return (seed>>>8)%n}
  const cases=[],observed=new Set()
  for(let j=0;j<repeats;j++) {
    const input=[255],out=[]
    let x=0,y=0
    for(let i=0;i<255;i++) {
      let a=Math.min(100,x+rand(5)),b=Math.min(a,y+rand(4))
      switch(rand(9)) {
        case 0:a=rand(256);break
        case 1:b=rand(256);break
        case 2:a=Math.max(0,x-1);break
        case 3:b=Math.max(0,y-1);break
        case 4:b=a+1;break
        case 5:a=Math.min(100,x+13);b=y+11;break
      }
      input.push(a,b)
      const err=a>100?41:a<x?42:b>100?41:b<y?42:b>a?43:b-y>10?44:0
      if(!err){x=a;y=b}
      observed.add(err)
      out.push(err,x,y,100-y)
    }
    cases.push([Buffer.from(input),0,Buffer.from(out)])
  }
  assert.deepEqual(observed,new Set([0,41,42,43,44]))
  return {code,cases}
}

function historyOfClips(program, repeats=4) {
  const definition=program.slice(0,program.indexOf("main noalloc"))
  const code=definition+
    "main={c:=Clip(100,15,4);n=read;each i<n{op=read;v=read;t=read;status={"+
      "op==0=>{edit c.cut(v) catch e=>e;0;}"+
      "op==1=>{edit c.resize(v) catch e=>e;0;}"+
      "op==2=>{edit c.retime(v) catch e=>e;0;}"+
      "edit c.cut(v).retime(t) catch e=>e;0;};"+
      "write status;write c.first();write c.count();write c.step();}0;}"
  let seed=0x8143
  function rand(max){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return (seed>>>8)%max}
  const cases=[],observed=new Set()
  for(let j=0;j<repeats;j++) {
    const input=[255],out=[]
    let x=100,y=15,z=4
    for(let i=0;i<255;i++) {
      const op=rand(4),t=rand(16)
      let v=rand(256)
      if(rand(2)) {
        if(op===0||op===3)v=160-rand(Math.floor(160/z)+1)*z
        if(op===1)v=rand(Math.floor(160/z)+1)
        if(op===2)v=rand(2)?1:z
      }
      input.push(op,v,t)
      const old=[x,y,z]
      let err=0
      function retime(frames) {
        if(!frames||(160-x)%frames!==0){err=41;return}
        y=frames;z=(160-x)/y
      }
      switch(op) {
        case 0:case 3:
          if(v>160||(160-v)%z!==0)err=41
          else if(v===160)err=42
          else {x=v;y=(160-x)/z;if(op===3)retime(t)}
          break
        case 1:
          if(v*z>160)err=41
          else if(v===0)err=42
          else {x=160-v*z;y=v}
          break
        case 2:retime(v);break
      }
      if(err)[x,y,z]=old
      assert.equal(x+y*z,160)
      observed.add(op+"/"+err)
      out.push(err,x,y,z)
    }
    cases.push([Buffer.from(input),0,Buffer.from(out)])
  }
  for(const op of [0,1,2,3])for(const code of op===2?[0,41]:[0,41,42])assert(observed.has(op+"/"+code))
  return {code,cases}
}

// A checked original sum and a bounded transfer imply that the credit
// fits. Test both operand orders and verify all fields after every error.
const conservation="object Book(tag,right,left){edit{keep left+right else fail 45;}"+
  "a()=left;b()=right;code()=tag;"+
  "give(n)?->{keep right->right+n,left->?;}take(n)?->{keep left->?,right->right-n;}"+
  "giveAgain(n)?->{keep left->left-n,right->?;}takeAgain(n)?->{keep right->?,left->left+n;}"+
  "one()?->{keep left->left-1,right->?;}nothing()?->{keep left->?,right->right+0;}"+
  "everything()?->{keep right->right+left,left->?;}}"+
  "buffer data[12];main={read into data[0..12]!=12=>65;"+
  "x:=Book(77,data[4:le32],data[0:le32]);n=data[8:le32];op=read;status={"+
  ["give(n)","take(n)","giveAgain(n)","takeAgain(n)","one()","nothing()","everything()"]
    .map((call,i)=>i+"=>{edit x."+call+" catch e=>e;0;}").map(s=>"op=="+s).join("")+
  "66;};print x.a();print x.b();print x.code();status;}"
function boundedTransfers(repeats) {
  const all=[],max=0xffff_ffff
  let seed=0xf43a8830
  function random(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed}
  function sample(a,b,n,op) {
    const data=Buffer.alloc(13)
    data.writeUInt32LE(a,0)
    data.writeUInt32LE(b,4)
    data.writeUInt32LE(n,8)
    data[12]=op
    const total=BigInt(a)+BigInt(b)
    const amount=[n,-n,n,-n,1,0,a][op]
    const left=BigInt(a)-BigInt(amount)
    const right=total-left
    const invalid=[total,left,right].some(v=>v<0n||v>0xffff_ffffn)
    const words=[invalid?a:left,invalid?b:right,77]
    all.push([data,invalid?45:0,Buffer.from(words.join("\n")+"\n")])
  }
  for(const a of [0,1,2,0x7fffffff,0x80000000,max-1,max]) {
    for(const b of [0,1,max-a,Math.min(max,max-a+1),max]) {
      for(let op=0;op<7;op++)for(const n of op<4?[0,a,b,max]:[0])sample(a,b,n,op)
    }
  }
  for(let i=0;i<repeats;i++) {
    const a=random(),b=i%3===1?max-a:random()
    sample(a,b,random(),i%7)
  }
  return all
}

function transactions() {
  const cases=[[0,0,0],[0,0,1],[60,95,10],[60,95,5],[99,1,99],[100,0,100],[100,100,255]]
  let state=71943
  function next(n) {
    state=(Math.imul(state,1664525)+1013904223)>>>0
    return (state>>>8)%n
  }
  for(let i=0;i<300;i++)cases.push([next(101),next(101),next(128)])
  return cases.map(([a,b,k])=>{
    const status=k>a?41:b+k>100?42:0
    return [Buffer.of(a,b,k),status,Buffer.from(status?[a,b]:[a-k,b+k])]
  })
}

function settlements() {
  const result=[]
  for(const [input] of transactions()) {
    const [a,b,n]=input
    for(const k of [n,n+1]) {
      const status=n>a?41:b+k>100?42:n!==k?43:b+k>90?44:0
      result.push([Buffer.of(a,b,n,k),status,Buffer.from(status?[a,b]:[a-n,b+k])])
    }
  }
  return result
}

// Keep all results live so an early store cannot hide behind the final
// getter. Exercise ordinary methods and simultaneous replacements.
// Dynamic row edits must preserve the old operands of a swap and the
// validity check on the first access, even for a no-op. A two-word
// projection must mask the proof bit out of a literal address.
// Both updates are observable, even when their intermediate copies
// disappear. An unused initial value must still read, call or trap.
const proposalAcc=`object Acc(value) {
  current() = value;
  flip(mask) -> { value -> value ^ mask; }
  addTo(base:Acc, term) -> { value -> base.current() +% term; }
}
`
const joint=proposalAcc+`main={
  v:=Acc(read);
  w:=Acc(0);
  edit v.flip(1) as part,w.addTo(part,17);
  edit w.flip(2) as part,v.addTo(part,21);
  v.current();
}`
function proposalCases(){
  const ending=result=>joint.replace("v.current();",result+";")
  return [
    [joint,40,"",[1]],
    [joint.replace("main={","both(n)={").replace("Acc(read)","Acc(n)")+"main=2+both(read);",42,"",[1]],
    [proposalSeries(1),54,"",[1]],
    [ending("w.current()"),19,"",[1]],
    [ending("v.current()+w.current()"),59,"",[1]],
    [ending("w.current()+v.current()+w.current()"),78,"",[1]],
    [ending("read+v.current()").replace("Acc(0)","Acc(read)"),42,"",[1,99,2]],
    [ending("read+v.current()").replace("Acc(0)","Acc(fetch())")+"fetch()=read;",42,"",[1,99,2]],
    [ending("v.current()").replace("v:=Acc(read);","a=read;a==0=>7;v:=Acc(a);"),7,"",[0]],
    [ending("v.current()").replace("v:=Acc(read);","a=read;a==0=>7;v:=Acc(a);"),40,"",[1]]
  ]
}
function proposalSeries(times=64) {
  return proposalAcc+"swap(n)={v:=Acc(n);w:=Acc(0);"+
    ("edit v.flip(1) as part,w.addTo(part,17);"+
     "edit w.flip(2) as part,v.addTo(part,21);").repeat(times)+
    "v.current();}"+
    Array.from({length:12},(_,i)=>"tail"+i+"(x)=x+"+(i+3)+";").join("")+
    "main=tail11(swap(read));"
}

function indexedCases() {
  const checks=[]
  for (const width of [2,3,4,5,8,15,16,31,63,64,125]) {
    const fields=Array.from({length:width},(_,i)=>"p"+i)
    const last=fields.at(-1)
    const values=fields.map((_,i)=>i+3)
    const probe="object R("+fields+"){a()=p0;b()="+last+";"+
      "span()="+last+"-%p0;sum()=p0+%"+last+";"+
      "swap()->{p0->"+last+","+last+"->p0;}bump()->{"+last+"->"+last+"+7;}"+
      "set()->{p0->42,"+last+"->4;}same()->{}}"+
      "buffer pad[3];buffer rows[3]:R;buffer end[1];"+
      "main={i=read;pad[2]->31;end[0]->44;rows[1]->R("+values+");"
    for(const [edit,a,b] of [["swap",width+2,3],["bump",3,width+9],["set",42,4],["same",3,width+2]]) {
      const inspect="print rows[1].a();print rows[1].b();print rows[1].sum();"+
        "print rows[i].span();print rows[0].sum();print rows[2].sum();print pad[2];print end[0];42;}"
      checks.push([probe+"edit rows[i]."+edit+"();"+inspect,42,
        [a,b,a+b,(b-a)>>>0,0,0,31,44,""].join("\n"),[1]])
    }
  }
  const points="object Point(tag,lo,hi,mask){sum()=lo+hi;range()=hi-lo;"+
    "ok()=hi>lo;quotient()=hi/lo;shift()=hi<<lo;part()=lo%hi;"+
    "double()=hi+hi;mix()=lo^mask;flip()->{lo->hi,hi->lo;}}"
  const at=points+"buffer v[3]:Point;main={v[1]->Point(7,20,22,4);"
  const local=points+"main={r=Point(7,20,22,4);"
  for(const [name,value] of [["sum",42],["range",2],["quotient",1],["shift",22<<20],
                            ["part",20],["double",44],["mix",16]]) {
    const tail="."+name+"();}"
    checks.push([at+"v[1]"+tail,value],[at+"i=read;v[i]"+tail,value,"",[1]],
      [local+"r"+tail,value],[at+"v[read]"+tail,value,"",[1]])
  }
  const per=pose+"buffer r[3]:P;main={i=read;r[1]->P(40,9);"
  for(const [op,ans] of [["swap()","9\n40\n"],["both(2,1)","42\n8\n"],
      ["copy()","9\n9\n"],["same()","40\n9\n"],["half(3)","40\n3\n"],
      ["swap().first(3).swap()","40\n12\n"]]) {
    checks.push([per+"edit r[i]."+op+";print r[1].a();print r[1].b();42;}",42,ans,[1]])
  }
  return checks.concat([
    [at+"v[1].ok()=>42;0;}",42],
    [at+"i=read;edit v[i].flip();v[i].ok()=>1;v[i].sum();}",42,"",[1]],
    [at+"print v[read].sum();read;}",42,"42\n",[1,42]],
    [points+"main={print Point(read,read,read,read).sum();read;}",42,"42\n",[1,20,22,9,42]],
    [points+"list v[3]:Point;main={i=read;v[]->Point(1,20,22,4);edit v[i].flip();v[i].sum();}",42,"",[0]],
    [points+"buffer v[3]:Point;apply(edit w:[Point],i)={edit w[i].flip();w[i].sum();}"+
      "main={v[1]->Point(7,20,22,4);apply(edit v[1..3],0);}",42],
    [per+"edit r[i+1].swap();r[1].b()+2;}",42,"",[0]],
    [per+"edit r[i].first(2),r[2].first(1);r[1].a();}",42,"",[1]],
    [per+"edit r[i].first(2) as x{ x.a()!=42=>fail 62; }?;r[1].a();}",42,"",[1]]
  ])
}
const indexedTraps=[
  ...["same()","swap()","both(1,1)","first(1)"].map(expr=>[
    pose+"buffer v[2]:P;main={i=read;i==256=>v[0].a()*100+v[0].b();"+
    "v[0]->P(31,44);edit v[i]."+expr+";0;}",[2],71]),
  ["object Item(x,a,b,c){sum()=a+b;}buffer v[2]:Item;"+
   "main={i=read;i==256=>v[0].sum();v[0]->Item(1,3100,44,2);v[i].sum();}",[2],71],
  ["object Item(x,a,b,c){ratio()=b/a;}buffer v[2]:Item;"+
   "main={i=read;i==256=>3144;v[1]->Item(1,0,22,2);v[i].ratio();}",[1],70]
]

function fixedEdits(){
  const checks=[]
  for(const width of [1,2,3,4,8,16,31,64,125,126,127]){
    const fields=Array.from({length:width},(_,i)=>"f"+i)
    const values=fields.map((_,i)=>i===width-1?41:17)
    const last=fields.at(-1)
    const shift="object Row("+fields+"){last()="+last+";add()->{"+last+"->"+last+"+%1;}}"
    checks.push([shift+"buffer rows[2]:Row;main={rows[1]->Row("+values+");edit rows[1].add();rows[1].last();}",42])
    if(width<2)continue
    const before=fields.map((_,i)=>i+1)
    const after=before.slice(1).concat(1)
    const body=fields.map((v,i)=>v+"->"+fields[(i+1)%width]).join(",")
    const rotate="object Rot("+fields+"){turn()->{"+body+";}"+
      fields.map((v,i)=>"at"+i+"()="+v+";").join("")+"}"
    const inspect=fields.map((_,i)=>"print rows[1].at"+i+"();").join("")
    // An odd offset also exercises the unaligned path.
    checks.push([rotate+"buffer lead[1];buffer rows[2]:Rot;main={lead[0]->42;rows[1]->Rot("+before+
      ");edit rows[1].turn();"+inspect+"lead[0];}",42,after.join("\n")+"\n"])
  }
  const perRow=pose+"buffer rows[3]:P;main={rows[1]->P(read,read);"
  for(const [operations,expected] of [
    ["edit rows[1].swap();","9\n40\n"],
    ["edit rows[1].copy();","9\n9\n"],
    ["edit rows[1].same();","40\n9\n"],
    ["edit rows[1].both(2,1);","42\n8\n"],
    ["k=read;edit rows[1].both(k,1);","42\n8\n"],
    ["edit rows[1].swap().first(3).swap();","40\n12\n"],
    ["edit rows[1].both(rows[1].b(),rows[1].a());","49\n4294967265\n"],
    ["each i<3{edit rows[1].both(i,1);}","43\n6\n"],
    ["when read==2{edit rows[1].swap();}edit rows[1].second(1);","9\n39\n"],
    ["edit rows[1].both(2,1) as x{x.a()>42=>fail 55;}?;","42\n8\n"]
  ])checks.push([perRow+operations+"print rows[1].a();print rows[1].b();42;}",42,expected,[40,9,2]])
  for (const [expr,input] of [["0,1",[]],["i,1",[0]],["0,j",[1]],["i,j",[0,1]]]){
    const [a,b]=expr.split(",")
    checks.push([cell+"buffer rows[2]:Cell;main={"+(a==="i"?"i=read;":"")+(b==="j"?"j=read;":"")+
      "rows[0]->Cell(10);rows[1]->Cell(30);edit rows["+a+"].add(1),rows["+b+"].add(1);"+
      "print rows[0].get();rows[0].get()+rows[1].get();}",42,"11\n",input])
  }
  return checks
}

function receiverCases() {
  const cases=[]
  for(const n of [1,2,3,5,8,16,17,31,32,33,63,64,125,126,127]) {
    const fields=Array.from({length:n},(_,i)=>"a"+i)
    const init=fields.map((_,i)=>i===n-1?41:i+1)
    const end=fields.at(-1)
    const def="object W("+fields+"){last()="+end+";bump()?->{"+end+"->"+end+"+1;"+
      end+">42=>fail 67;}}"
    const start="main={r:=W("+init+");"
    cases.push([def+start+"edit r.bump()?;r.last();}",42])
    cases.push([def+start+"edit r.bump()?;edit r.bump()?;r.last();}",67])
    // An extra live slot after the receiver must survive both calls.
    if(n<127)cases.push([def+start+"extra=2;edit r.bump()?;r.last()+extra;}",44])
  }
  const pair="object P(x,y){sum()=x+y;set(n)?->{x->n;n>30=>fail 62;y->n+1;}}"
  for(const [body,answer] of [
    ["edit p.set(p.sum())?;p.sum();",23],
    ["edit p.set(20)?;edit p.set(p.sum())?;0;",62],
    ["edit p.set(20).set(21)?;p.sum();",43],
    ["edit p.set(35) catch err=>p.sum()+err;0;",73],
    ["edit p.set(20).set(37) catch err=>p.sum();0;",11],
    ["q:=P(7,8);edit p.set(9),q.set(31) catch e=>p.sum()+q.sum();0;",26],
    ["edit p.set(10)?;v=7;edit p.set(v+p.sum())?;p.sum()+v;",64],
    ["when p.sum()==11{edit p.set(13)?;}p.sum();",27],
    ["each i<20{edit p.set(i)?;}p.sum();",39],
    ["res={edit p.set(17)?;p.sum();};res;",35]
  ]) cases.push([pair+"main={p:=P(5,6);"+body+"}",answer])
  cases.push([pair+"run(n)?={p:=P(n,2);edit p.set(n)?;p;}main=run(20)?.sum();",41])
  cases.push([pair+"run(n)?={p:=P(n,2);edit p.set(n)?;p;}main=run(33)?.sum();",62])
  cases.push([pair+"trace(n)={print n;0;}main={p:=P(5,6);defer trace(p.sum());edit p.set(31)?;0;}",62,"11\n"])
  return cases
}

function casesByWidth() {
  const rows=[]
  for(const n of [1,2,3,4,8,15,16,17,31,32,63,64,126,127]) {
    const fields=Array.from({length:n},(_,i)=>"a"+i).join(",")
    const values=Array.from({length:n},(_,i)=>i===n-1?41:17).join(",")
    const name="a"+(n-1)
    const def="object W("+fields+"){last()="+name+";bump()->{"+name+"->"+name+"+1;}}"
    rows.push([def+"main=W("+values+").bump().last();",42])
    if(n<127) {
      const pair="object Other(v){last()=v;bump()->{v->v+1;}}role R=Other|W;"
      rows.push([def+pair+"main=R(W("+values+")).bump().last();",42])
    }
  }
  return rows
}

async function sessionChecks(selfWasm,nativeCompiler,all,compile,example) {
  let edits=0
  for (const target of [...all,"macos-system"]) {
    const sessions=[await openSession(selfWasm,target)]
    if(nativeCompiler)sessions.push(openNativeSession(target))
    for(const session of sessions) {
      const source=rates+
        "quote(v:Price)=v.cost(4);other(n)=n+2;"+
        "main={v:=Price(Rate(10,3));edit v.raise(2)?;quote(v)+other(1);}"
      let text=source
      function check(reply) {
        assert.deepEqual(Buffer.from(reply.bytes),Buffer.from(compile(text,target)),target)
        edits++
      }
      try {
        check(await session.compile(text))
        for(const [before,after] of [
          ["raise(2)","raise(3)"],["fee+k","fee+3*k"],["base+n*step","base+n*step+1"],
          ["n+2","n+3"],["Fixed|Rate","Rate|Fixed"],["Rate(10,3)","Fixed(22)"],
          ["v.cost(4)","v.cost(3)"],["raise(3)","raise(1).raise(1)"],
          ["?;quote"," catch code => code;quote"],
          [" catch code"," as nextPrice {nextPrice.cost(1)>99=>fail 31;} catch code"],
          ["cost(1)>99","cost(1)>12"],["fail 31","fail nextPrice.cost(1)"]
        ]) {
          const at=text.indexOf(before)
          assert(at>=0,before)
          text=text.replace(before,after)
          check(await session.edit(at,before.length,after))
        }
        const at=text.indexOf("v.cost")
        await assert.rejects(session.edit(at,6,"v.unit"),SyntaxError)
        check(await session.repeat())
        check(await session.restart())
        // The compiler temporarily writes far past the final end of swap.
        // No successor may be lost, even on the second edit or a layout edit.
        text="record Shared(a,b);"+proposalSeries()
        check(await session.compile(text))
        for(const [from,to,min] of [
          ["part,17","part,18",12],["part,18","part,17",12],
          ["a,b","b,a",12],["b,a","a,b",12],["tail11(swap","tail10(swap",12],
          ["value;","value+1;",0],["value+1;","value;",0],
          ["part,17","part,19",12]
        ]) {
          const pos=text.indexOf(from)
          assert(pos>=0)
          text=text.replace(from,to)
          const reply=await session.edit(pos,from.length,to)
          assert(reply.reused>=min,target+" "+from)
          check(reply)
        }
        check(await session.repeat())
        check(await session.restart())
        text=example("reel")
        check(await session.compile(text))
        for(const [from,to] of [
          ["clip.trim(76)","clip.trim(77)"],
          ["frames -> ?, free -> ?","free -> ?, frames -> ?"],
          ["start + frames * ticks","frames * ticks + start"],
          ["frames * stride","frames * stride + 1"],
          ["fail 52","fail 57"],
          ["free -> ?, frames -> ?;","free -> ?, frames -> ? else fail 59;"],
          ["frames * stride + 1","frames * stride"]
        ]) {
          const pos=text.indexOf(from)
          assert(pos>=0,from)
          text=text.replace(from,to)
          check(await session.edit(pos,from.length,to))
        }
        // Make both equations depend on both unknowns. No partial plan
        // from the rejected edit may survive the session restart.
        await assert.rejects(session.edit(text.indexOf(" + start"),8," + free + start"),SyntaxError)
        check(await session.repeat())
        check(await session.restart())
        text=example("capacity")
        check(await session.compile(text))
        for(const [from,to] of [
          ["cache.resize(9, 6)","cache.resize(7, 6)"],
          ["frames * stride","frames * stride + 1"],
          [" + audio.size() else"," + 2 * audio.size() else"],
          ["frames * stride + 1","frames * stride"],
          [" + 2 * audio.size() else"," + audio.size() else"],
          ["keep free -> ?;","keep free -> ? else fail 62;"],
          ["else fail 51","else fail 53"]
        ]) {
          const pos=text.indexOf(from)
          assert(pos>=0,from)
          text=text.replace(from,to)
          check(await session.edit(pos,from.length,to))
        }
        await assert.rejects(session.edit(text.indexOf("video.size()"),12,"video.frames"),SyntaxError)
        check(await session.repeat())
        check(await session.restart())
        text=example("pickup")
        check(await session.compile(text))
        for(const [from,to] of [
          ["bill.due()","bill.due()-1"],
          ["before(picked).left()","stock.left()"],
          ["stock.left() - picked.left()","before(picked).left() - picked.left()"],
          ["bill.due()-1","ticket.due()"],
          ["ticket.due()","bill.due()"],
          ["qty, cost","cost, qty"],
          ["cost, qty","qty, cost"],
          ["free - n","free - n + 1"],
          ["free - n + 1","free - n"]
        ]) {
          const pos=text.indexOf(from)
          assert(pos>=0,from)
          text=text.replace(from,to)
          check(await session.edit(pos,from.length,to))
        }
        await assert.rejects(session.edit(text.indexOf("as picked"),9,"as gone"),SyntaxError)
        check(await session.repeat())
        check(await session.restart())
        text=example("pipeline")
        check(await session.compile(text))
        for (const [from,to] of [
          ["> 10 => fail 44","> 15 => fail 44"],
          ["before(upload)","before(encode)"],
          ["before(done)","before(pending)"],
          ["before(pending)","before(done)"],
          ["before(encode)","before(upload)"],
          ["90, 88","91, 88"],
          ["done, pending","pending, done"],
          ["pending, done","done, pending"]
        ]) {
          const pos=text.indexOf(from)
          assert(pos>=0,from)
          text=text.replace(from,to)
          check(await session.edit(pos,from.length,to))
        }
        await assert.rejects(session.edit(text.indexOf("before(upload)"),14,"before(job)"),/before needs/)
        check(await session.repeat())
        check(await session.restart())
        // Reuse every preceding scalar method, including the checked
        // transitions. A policy or signature change rechecks the callers.
        text="object Stock(free,held){edit{keep free+held else fail 41;}"+
             "left()=free;used()=held;take(n)?->{keep held->held+n,free->?;}"+
             "give(n)?->{keep held->held-n,free->?;}}"+
             "main={x:=Stock(40,2);edit x.take(1)?;x.left()+x.used();}"
        check(await session.compile(text))
        for(const [from,to,count] of [
          ["take(1)","take(2)",4],["fail 41","fail 42",0],
          ["take(2)","take(3)",4],["held+n","held+n+0",2],
          ["take(3)","take(4)",4],["left()=free","left()=held",0],
          ["take(4)","take(1)",4],["free,held","held,free",0],
          ["take(1)","take(2)",4]
        ]) {
          const pos=text.indexOf(from)
          assert(pos>=0,from)
          text=text.replace(from,to)
          const reply=await session.edit(pos,from.length,to)
          assert.equal(reply.reused,count,target+" "+from)
          check(reply)
        }
        await assert.rejects(session.edit(text.indexOf("take(n)"),7,"take(n,m)"),/wrong argument count/)
        check(await session.repeat())
        check(await session.restart())
        text=conserved
        check(await session.compile(text))
        for(const [from,to] of [["90","89"],["payer.get()+","payer.get()*"],["43","67"]]) {
          const pos=text.indexOf(from)
          assert(pos>=0)
          text=text.replace(from,to)
          check(await session.edit(pos,from.length,to))
        }
        const law=text.indexOf("payer.get()*shop.get()")
        assert(law>=0)
        text=text.replace("payer.get()*shop.get()","sum(.get())")
        check(await session.edit(law,"payer.get()*shop.get()".length,"sum(.get())"))
        await assert.rejects(session.edit(law,"sum(.get())".length,"sum(.private())"),SyntaxError)
        check(await session.repeat())
        // Do not leak a proposed binding after a failed reparse.
        await assert.rejects(session.edit(text.indexOf("as shop")+3,4,"payer"),SyntaxError)
        check(await session.repeat())
        check(await session.restart())
        text=meter+"use(n)={x:=Meter(n);edit x.mix(1,2);edit x.add(1);x.get();}main=use(40);"
        check(await session.compile(text))
        for(const [from,to] of [
          ["1,2","1,3"],["^mask","|mask"],["v+%k","v-%k"],["1,3","1,n"],
          ["1,n","1,2"],["|mask","^mask"],["v-%k","v+%k"],["x.add(1)","x.same()"]
        ]) {
          const pos=text.indexOf(from)
          assert(pos>=0)
          text=text.replace(from,to)
          check(await session.edit(pos,from.length,to))
        }
        // A public record may change the offset read inside a method
        // without changing a single call in main. Compare the exact bytes.
        for(const [program,expected] of [
          ["object Box(p:Point){one()=p.x;}main=Box(Point(42,7)).one();",7],
          ["object Box(p:Point){one()=p.x;inc()->{p.x->p.x+1;}}"+
           "main=Box(Point(42,7)).inc().one();",8],
          ["object Box(p:Point){one()=p.x;}object Gift(p:Point){one()=p.y;}"+
           "role Shape=Box|Gift;main=Shape(Box(Point(42,7))).one();",7],
          ["object Box(p:Point){one()=p.x;}object Nest(b:Box){one()=b.one();}"+
           "main=Nest(Box(Point(42,7))).one();",7]
        ]) {
          text="record Point(x,y);"+program
          check(await session.compile(text))
          for (const [from,to] of [["x,y","y,x"],["y,x","y  ,x"],["y  ,x","x,y"]]) {
            const pos=text.indexOf(from)
            text=text.replace(from,to)
            const result=await session.edit(pos,from.length,to)
            check(result)
            if(target==="wasm32") {
              const mod=new WebAssembly.Module(result.bytes)
              assert.equal(new WebAssembly.Instance(mod).exports.main(),expected+(to==="x,y"?35:0))
            }
          }
        }
        // The edit block is outside every method's source window. Only
        // the check itself depends on the offset of p.x in this program.
        text="record Point(x,y);object Marker(p:Point){edit{p.x>10=>fail 42;}ok()?->{}}"+
          "main={b:=Marker(Point(4,55));edit b.ok() catch e=>e;0;}"
        check(await session.compile(text))
        for(const [from,to,code] of [
          ["x,y","y,x",42],["42","77",77],["p.x","p.y",0],
          ["y,x","x,y",77],["10","60",0],["60","1",77]
        ]) {
          const pos=text.indexOf(from)
          assert(pos>=0,from)
          text=text.replace(from,to)
          const r=await session.edit(pos,from.length,to)
          check(r)
          if(target==="wasm32")assert.equal(new WebAssembly.Instance(new WebAssembly.Module(r.bytes)).exports.main(),code)
        }
        await assert.rejects(session.edit(text.indexOf("77"),2,"0"),SyntaxError)
        check(await session.repeat())
        check(await session.restart())
        text=tile+"main=Tile(6,7).resize(3)?.height();"
        check(await session.compile(text))
        for(const [from,to,code] of [
          ["resize(3)","resize(5)",41],["fail 41","fail 45",45],["resize(5)","resize(7)",6],
          ["h<2","h<7",42],["h<7","h<2",6],["w*h","w+h",6],
          ["w->n,h->?","h->n,w->?",7],["w+h","w*h",7],
          ["resize(7)","resize(3)",3],["height();","width();",14],
          ["h->n,w->?","w->n,h->?",3],["w*h","h*w",3]
        ]) {
          const pos=text.indexOf(from)
          assert(pos>=0,from)
          text=text.replace(from,to)
          const reply=await session.edit(pos,from.length,to)
          check(reply)
          if(target==="wasm32")assert.equal(new WebAssembly.Instance(new WebAssembly.Module(reply.bytes)).exports.main(),code)
        }
        for(const [from,to] of [["h*w","h*w+h"],["w->n,h->?","w->?,h->?"],["h*w","w+1"]]){
          const pos=text.indexOf(from)
          assert(pos>=0,from)
          await assert.rejects(session.edit(pos,from.length,to),SyntaxError)
          check(await session.repeat())
        }
        check(await session.restart())
        text=reservoir+"main={w:=Stock(10,0);edit w.reserve(4)?;w.left();}"
        check(await session.compile(text))
        for(const [from,to] of [
          ["held>6","held>3"],["free+held","held+free"],["free-%n","free-%n-1"],
          ["free-%n-1","free-%n"],["reserve(4)","reserve(2)"],["held+free","free+held"]
        ]) {
          const pos=text.indexOf(from)
          assert(pos>=0,from)
          text=text.replace(from,to)
          check(await session.edit(pos,from.length,to))
        }
        text=pose+"probe(n)={v:=P(n,8);edit v.first(2);v.a();}main=probe(40);"
        check(await session.compile(text))
        for(const [from,to] of [
          ["first(k)->{x->x+k;}", "first(k)->{x->x-k;}"],
          ["x->x-k;", "y->x-k;"],["y->x-k;", "x->y,y->x;"],
          ["v.first(2)", "v.swap()"],["x->y,y->x;", "x->y;y->x;"],
          ["v.a();", "v.b();"]
        ]) {
          const pos=text.indexOf(from)
          assert(pos>=0,from)
          text=text.replace(from,to)
          check(await session.edit(pos,from.length,to))
        }
        await assert.rejects(session.edit(text.indexOf("v.b();")+2,1,"hidden"),SyntaxError)
        check(await session.repeat())
        check(await session.restart())
        text="record Pair(a,b);"+meter+
          "run(n)={x:=Meter(n);edit x.mix(3,4);x.get();}main=run(Pair(40,42).a);"
        check(await session.compile(text))
        const position=text.indexOf("a,b")
        text=text.replace("a,b","b,a")
        const repacked=await session.edit(position,3,"b,a")
        check(repacked)
        assert(repacked.reused>=1,target+" recheck only layout-dependent functions")
      } finally {await session.close()}
    }
  }
  return edits
}

export async function verifyObjects({all,build,directCompile,seedCompile,selfWasm,nativeCompiler,execute,source,host,run}) {
  let images=0,runs=0,transfers=0,traps=0
  const programs=[...valid,...casesByWidth(),...receiverCases(),...fixedEdits(),...indexedCases(),...proposalCases()]
  if(process.argv.includes("--deep"))programs.push(...projections(),...arithmeticTransitions(),...childCasesDeep())
  for(const [name,out] of testSource)programs.push([source(name),0,out])
  for(const code of invalid) {
    for(const release of [false,true]) {
      let reason
      for(const compiler of [directCompile,seedCompile]) {
        assert.throws(()=>compiler(code,"wasm32",{release}),e=>{
          assert(e instanceof SyntaxError,code)
          if(reason)assert.equal(e.message,reason,code)
          reason=e.message
          return true
        },code)
      }
    }
  }
  const cases=transactions(),posted=settlements()
  const bounded=boundedTransfers(process.argv.includes("--deep")?1200:120)
  let moved=0
  const plans=historyOfPlans(source("budget"),process.argv.includes("--deep")?64:4)
  const clips=historyOfClips(source("clip"),process.argv.includes("--deep")?64:4)
  const pipeline=historyOfReports(source("pipeline"),process.argv.includes("--deep")?64:4)
  const pickup=pickupHistory(source("pickup"),process.argv.includes("--deep")?64:4)
  const reels=historyOfReels(source("reel"),process.argv.includes("--deep")?64:4)
  const space=capacityHistory(source("capacity"),process.argv.includes("--deep")?64:4)
  let changes=0,moves=0,reports=0,purchases=0,resizes=0,reelMoves=0
  for(const target of all)for(const release of [false,true]) {
    function generate(s) {
      const bytes=Buffer.from(directCompile(s,target,{release}))
      assert.deepEqual(bytes,Buffer.from(seedCompile(s,target,{release})),target+" "+s.slice(-80))
      images++
      return bytes
    }
    const wasm=target==="wasm32"
    function runner(s) {
      const b=generate(s)
      const proc=wasm?null:machine(target,b)
      return (data,expected,out)=>{
        if(wasm)assert.deepEqual(execute(b,data),[expected,out],s)
        else {
          const r=proc(data)
          assert.equal(r.status,target.startsWith("windows")?expected:expected&255,target+" "+s)
          assert.deepEqual(r.stdout,out,s)
        }
      }
    }
    for (const [s,expected,out="",input=[]] of programs) {
      runner(s)(Buffer.from(input),expected,Buffer.from(out))
      runs++
    }
    // A plain receiver with no hidden work needs just the requested
    // word even in development. Keep the same declarations on both sides.
    const getter="object Probe(a,b,c,d,e){get()=d;}purePick(a,b,c) pure=b;"
    for(const expr of ["Probe(1,2,3,42,5).get()","purePick(1,42,3)"]) {
      assert.deepEqual(generate(getter+"main="+expr+";"),generate(getter+"main=42;"),
        target+" projected constant in "+(release?"release":"development"))
    }
    runner(getter+"main={p=Probe(read,read,read,read,read).get();p+read;}")(
      Buffer.of(11,13,15,17,19,25),42,Buffer.alloc(0))
    runner(getter+"main={p=purePick(read,read,read);p+read;}")(
      Buffer.of(11,17,19,25),42,Buffer.alloc(0))
    runs+=2
    if(!wasm) {
      const local=source("reel").split("main noalloc")[0]+
        "main noalloc={r:=Reel(100,15,4,3,15);edit r.trim(108)?;edit r.resize(12)?;"+
        "edit r.reserve(33)?;r.count()+r.available();}"
      const steps=[local,local.replaceAll("edit r.","r->r.")].map(text=>{
        const result=machine(target,generate(text))()
        assert.equal(result.status,42)
        runs++
        return result.steps
      })
      assert(steps[0]<steps[1],target+" in-place receiver transfer")
    }
    const plan=runner(plans.code)
    for(const [input,status,out] of plans.cases) {
      plan(input,status,out)
      changes+=input[0]
    }
    const clip=runner(clips.code)
    for(const [input,status,out] of clips.cases) {
      clip(input,status,out)
      moves+=input[0]
    }
    for(const code of [reels.code,separateEquations(reels.code)]) {
      const reel=runner(code)
      for(const [input,status,out] of reels.cases) {
        reel(input,status,out)
        reelMoves+=input[0]
      }
    }
    const report=runner(pipeline.code)
    for(const [input,status,out] of pipeline.cases) {
      report(input,status,out)
      reports+=input[0]
    }
    const resize=runner(space.code)
    for(const [input,status,out] of space.cases) {
      resize(input,status,out)
      resizes+=input[0]
    }
    const buy=runner(pickup.code)
    for(const [input,status,out] of pickup.cases) {
      buy(input,status,out)
      purchases+=input[0]*17
    }
    const book=runner(conservation)
    for(const [input,code,out] of bounded){book(input,code,out);moved++}
    const transfer=runner(bank)
    for(const [input,code,out] of cases) {transfer(input,code,out);transfers++}
    for(const program of [conserved,grouped]) {
      const post=runner(program)
      for(const [input,code,out] of posted) {post(input,code,out);transfers++}
    }
    assert.deepEqual(generate(sumChildren),generate(sumChildren.replace("sum(.get())","a.get()+b.get()+c.get()")),
      target+" child sum visits a child once regardless of width")
    assert.deepEqual(generate(conserved),generate(conserved.replace("payer.get()+shop.get()","sum(.get())")),
      target+" group conservation has the same cost as its explicit expression")
    for(const [s,input,expected] of [
        ["object Trap(v){edit{v==0=>fail v;}set(k)?->{v->k;}get()=v;}main=Trap(1).set(0)?.get();",[],71],
        ["object Trap(v){edit{42/v==2=>fail 45;}set(k)?->{v->k;}get()=v;}main=Trap(1).set(0)?.get();",[],70],
        [pose+"main={v:=P(42,2);edit v.half(0);v.a();}",[],70],
        [pose+"main=P(42,2).half(0).a();",[],70],
        [pose+"main={v:=P(42,2);edit v.second(1/0);v.a();}",[],70],
        [pose+"main={v:=P(42,1/0);edit v.same();v.a();}",[],70],
        ["object A(x,y){get()=x;mix(k)->{y->y%k;y->0;}}main=A(42,2).mix(0).get();",[],70],
        [collisions[0],[1,0],71],[collisions[1],[1,0],71],[collisions[2],[0,1],71],
        [trappedCheck,[0],70],[trappedCheck,[255],71],
        ...indexedTraps,
        [joint.replace("Acc(0)","Acc(100/read)"),[1,0],70],
        [joint.replace("Acc(0)","Acc(inv(read))")+"inv(n)=100/n;",[1,0],70],
        [trappedDependencies[0],[1,0],70],
        [trappedDependencies[1],[0,0],71],[trappedDependencies[1],[1,2],71],
        [meter+"main={x:=Meter(42);edit x.add(1/0);x.get();}",[],70],
        ["object A(v){get()=v;mix(a,b)->{v->(v/a)+b;}}main=A(42).mix(0,42).get();",[],70],
        [checked,[0,0],71],[checked,[0,2],71],[checked,[2,0],71],
        [pair+"main=Pair(42,1/read).left();",[0],70],
        [pair+"buffer v[1]:Pair;get(s:[Pair])=s[read].right();main=get(v);",[1],71],
        [cell+"buffer a[1]:Cell;main=a[read].get();",[2],71]]) {
      const b=generate(s)
      if(wasm) {
        let i=0
        const mod=new WebAssembly.Module(b)
        const app=new WebAssembly.Instance(mod,{env:{read:()=>input[i++]??256}})
        assert.throws(()=>app.exports.main(),WebAssembly.RuntimeError)
        if(s===checked||s===trappedCheck||collisions.includes(s)||trappedDependencies.includes(s)||indexedTraps.some(([src])=>src===s)) {
          // Call the very same instance again with EOF before any reset.
          assert.equal(app.exports.main(),3144,"edit changed a row before a trap")
        }
      } else assert.equal(machine(target,b)(Buffer.from(input)).status,expected)
      traps++
    }
    if(release) {
      const tiny=generate("main=42;")
      for(const s of [
        fixedRow,
        "object Span(k,a,b,c){len()=b-a;}main=Span(7,20,62,2).len();",
        "object Pair4(x,y,z,t){shift(d)->{y->y+%d,z->z-%d;}span()=z-y;}"+
          "main={v:=Pair4(1,0,46,2);edit v.shift(2);v.span();}",
        pose+"main=P(40,1).first(2).a();",
        pose+"main=P(0,42).swap().a();",
        pose+"main={v:=P(7,42);edit v.swap();v.a();}",
        meter+"main=Meter(41).mix(1,2).get();",
        cell+"main=Cell(40).add(2).get();",
        pair+"main=Pair(42,9).left();",
        "object X(n){inc()->{n->n+1;}get()=n;}main=X(41).inc().get();",
        "object X(n){same()->{}get()=n;}main=X(42).same().get();",
        rates+"main=Price(Fixed(42)).cost(1);",
        rates+"main=Price(Rate(12,3)).cost(10);",
        "f(v)=v;sum(a,b)=a+b;main=f(sum(40,2));"
      ])assert.deepEqual(generate(s),tiny,"unnecessary method frame on "+target)
      const solved=tile+"main=Tile(6,7).resize(read)?.height();"
      const expanded=solved.replace("keep w->n,h->?;", "keep (w->n)*(h->?) else fail 41;")
      if(wasm||target.startsWith("linux")) {
        assert(generate(solved).length<generate(expanded).length,target+" repeated equation")
        assert(generate(source("reel")).length<generate(separateEquations(source("reel"))).length,
          target+" no redundant checks after resolving both equations")
      }
      assert.deepEqual(generate(joint),generate("main=(((read^1)+%17)^2)+%21;"),target+" joint edits")
      const scalarRead=generate("main=read+%1;")
      for(const n of [2,8,64,127])assert.deepEqual(generate(wideEdit(n)),scalarRead,target+" "+n+" fields")
      assert.deepEqual(generate(pose+"main={x:=P(read,read);edit x.swap();x.b()-%x.a();}"),
        generate("main=read-%read;"),target+" preserve read order")
      assert.deepEqual(generate(selectPrice+"main=choose(read).value();"),
        generate("record P(x,y,t);choose(n)={n==0=>P(42,0,0);P(42,3,1);}main=choose(read).x;"))
      for(const [body,scalar] of [
        ["edit x.add(1);edit x.add(1);","x->x+%2;"],
        ["edit x.add(1);edit x.sub(1);",""],
        ["edit x.mix(7,3);edit x.mix(5,12);","x->(x^7)+%3;x->(x^5)+%12;"]
      ])assert.deepEqual(generate(meter+"main={x:=Meter(read);"+body+"x.get();}"),
         generate("main={x:=read;"+scalar+"x;}"),target+" "+body)
      assert.deepEqual(generate(cell+"main=Cell(read).add(2).get();"),generate("main=read+2;"))
      assert.deepEqual(generate(rates+"main=Price(Rate(read,read)).cost(read);"),
        generate("main=read+read*read;"))
      for(const [name,out] of testSource) {
        const file="bin/"+name+(target.startsWith("windows")?".exe":"")
        const b=generate(source(name))
        if(build)assert.deepEqual(b,build(source(name),target,{release}))
        if(host===target&&existsSync(file)) {
          assert.deepEqual(read(file),b)
          assert.equal(run(file,"").stdout.toString(),out)
        }
      }
    }
  }
  const edits=await sessionChecks(selfWasm,nativeCompiler,all,directCompile,source)
  console.log("ok ",programs.length,"object programs,",invalid.length,"invalid,",images,"images,",
    runs,"runs,",transfers,"transfers,",changes,"plan steps,",moves,"clip steps,",reelMoves,"reel steps,",reports,"progress reports,",purchases,"pickup requests,",resizes,"cache changes,",moved,"u32 transfers,",traps,"traps,",edits,"session builds")
}
