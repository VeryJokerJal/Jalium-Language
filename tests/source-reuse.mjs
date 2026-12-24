// The directory (and its small parser scratch area) exists only above
// 1 MiB in a single build. Compile each case on both sides of that gate.
// Padding goes after the program so line and column numbers must agree.
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

const start=`buffer bytes[129];
object Cell(a,b) {
  put(x)->{a->x;}
  give(x)?->{x>255=>fail 73;b->x;}
  left()=a;
  last()=b;
  sum()=a+%b;
}
main={
  read into bytes[0..129]!=129=>65;
  cell:=Cell(7,29);
  v:=read;
  z:=v^42;
`
const tail="print v;print z;print cell.left();print cell.last();0;}"
const change=i=>`edit cell.put(((v +% bytes[${i}]) *% 19) & 255);
  edit cell.give( (v ^ bytes[${i}]) & 255 )?;
  v -> (v ^ cell.left()) +% 17 +% bytes[${i}];
  v -> v ^ cell.last();
  z -> z +% v;
`
const pad="\n//"+" ".repeat(1024*1024)
const indexes=["0","01","9","10","127","000000128","40","4","0x4d","1_0"," 11 ","8+%2"]
const values=[0,1,9,10,127,128,40,4,77,10,11,10]

export function verifySourceReuse({all,directCompile,seedCompile}) {
  const common=start+indexes.map(change).join("")
  const source=common+tail
  const patterns=[
    source,
    start+change(1)+change(129)+tail,
    start+change(1)+change(2)+change(999999999)+tail,
    // Vary interior bytes in long slices. The first and last words
    // and the total length alone cannot establish a match.
    start+[
      "edit cell.put((v +% 1 +% 9 +% 3 +% 4 +% 5 +% bytes[3]) *% 1 +% 2 +% 3 +% 4 +% 5 +% 6 +% 7 +% 8);",
      "edit cell.put((v +% 1 +% 9 +% 3 +% 7 +% 5 +% bytes[4]) *% 1 +% 2 +% 3 +% 4 +% 5 +% 6 +% 7 +% 8);",
      "edit cell.put((v +% 1 +% 9 +% 3 +% 4 +% 5 +% bytes[5]) *% 1 +% 2 +% 3 +% 4 +% 9 +% 6 +% 7 +% 8);",
      "edit cell.put((v +% 1 +% 9 +% 3 +% 4 +% 5 +% bytes[6]) *% 1 +% 2 +% 3 +% 4 +% 5 +% 6 +% 7 +% 8);",
      "v -> v                    ^ cell.left();",
      "v -> v                    | cell.left();",
      "v -> v                    ^ cell.left();"
    ].join("\n")+tail,
    start+change(3)+change(4)+`
      when v>0 {w=v;z -> z ^ w;z -> z ^ w;}
      when v==0 {j=3;w=read;z -> z ^ w;z -> z ^ w;}
      v -> (v ^ cell.left()) *% z, z -> v +% 99;
      v -> (v ^ cell.left()) // resume here
           +% (z & 3);
      v -> (v ^ cell.left()) +% 1 *% z;
      v -> (v ^ cell.last());
      edit cell.put(bytes[4]+%bytes[5]);
      edit cell.put(bytes[7]+%bytes[6]);
      v -> v ^ cell.sum();
      v -> v ^ cell.sum();
      `+tail
  ]
  let checks=0
  for(const target of all)for(const release of [false,true]) {
    for(const [idx,text] of patterns.entries()) {
      const label=target+" release="+release+" sample="+idx
      const expected=Buffer.from(seedCompile(text,target,{release}))
      const enlarged=Buffer.from(directCompile(text+pad,target,{release}))
      assert(enlarged.equals(expected),label)
      if(target==="linux-x64" && idx<3) {
        const run=machine(target,enlarged)
        for(const seed of [0,41,255]) {
          const input=Buffer.from(Array.from({length:130},(_,i)=>(i*113+seed)&255))
          const got=run(input)
          assert.equal(got.status,idx?71:0,label)
          let v=input[129], z=v^42, a, b
          for(const i of values) {
            a=((v+input[i])*19)&255
            b=(v^input[i])&255
            v=((v^a)+17+input[i])^b
            z=(z+v)>>>0
          }
          assert.equal(got.stdout.toString(),idx?"":[v,z,a,b,""].join("\n"),label)
        }
      }
      checks++
    }
  }
  const invalid=[
    "v -> (v ^ cell.left()) +% ;",
    "v -> (v ^ cell.left()), v -> v +% 1;",
    "v -> (v ^ cell.left()) == false;",
    "v -> v ^ cell.last(1);",
    "v -> v ^ cell.last()?;",
    "v -> v ^ cell.last();\nunknown;",
    "edit cell.put(((v +% bytes[4294967296]) *% 19) & 255);",
    "edit cell.put(((v +% bytes[12z]) *% 19) & 255);",
    "edit cell.put(((v +% bytes[123]) *% 19) & 255)?;",
    "edit cell.put(((v +% bytes[1]) *% 19) & 255,0);",
    "edit cell.give( (v ^ bytes[7]) & 255 );",
    "q=bytes;edit cell.put(bytes[1]);bytes[0]->1;print q[0];",
    "when v>0 {w=v;z -> z ^ w;z -> z ^ w;}z -> z ^ w;",
    "when v>0 {w=v;z -> z ^ w;z -> z ^ w;}when v==0 {j=0;z -> z ^ w;}",
    "when v>0 {w=v;z -> z ^ w;z -> z ^ w;}when v==0 {w=true;z -> z ^ w;}"
  ]
  function diagnostic(build,text) {
    let diagnostic
    assert.throws(()=>build(text,"check"),e=>{
      diagnostic=e.message
      return e instanceof SyntaxError
    },text.slice(0,180))
    return diagnostic
  }
  for(const bad of invalid) {
    const text=common+bad+"\n"+tail
    assert.equal(diagnostic(directCompile,text+pad),diagnostic(seedCompile,text),bad)
    checks++
  }
  console.log("ok ",checks,"large and small source pairs, projections, suffixes, bounds, scopes and diagnostics")
}
