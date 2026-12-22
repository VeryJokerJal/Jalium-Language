// Keep the append prefix and child links observable even if a
// later visit fails. No test relies just on the final sum.
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

const standard=`record Wide(hi,lo); record Node(item,left,right);
  buffer input[25]; buffer total[3]:Wide; list nodes[255]:Node;
  addPair(a:Wide,h,l)={
    carry={a.lo+%l<l=>1;0;};
    Wide(a.hi+%h+%carry,a.lo+%l);
  }
  add(h,l)={ result=addPair(total[1],h,l); total[1]->result; 11; }
  make(item,d)={
    d==0=>{nodes[]->Node(item,0,0);nodes.size;}
    a=make(item*%2+%1,d-%1);
    b=make(item*%2+%2,d-%1);
    nodes[]->Node(item,a,b);
    nodes.size;
  }
  walk(root)={
    r=nodes[root-%1];
    do add(0,r.item);
    when r.left!=0 {
      do walk(r.left); do walk(r.right);
    }
    33;
  }
  main={
    read into input[0..25]!=25=>65;
    total[1]->Wide(input[8:le32],input[12:le32]);
    each j<input[4:le32]{ nodes[]->Node(42,0,0); }
    write 37;
    n=make(input[0:le32],input[24]);
    print n;
    when input[16:le32]!=0xffffffff{
      nodes[n-1]->Node(123,input[16:le32],input[20:le32]);
    }
    print walk(n);
    print add(input[0:le32],input[12:le32]);
    pair=total[1];print pair.hi;print pair.lo;
    each j<n {r=nodes[j];write r.item; write r.left; write r.right;}
    0;
  }`
function packet(depth,prior,seed,left=0xffffffff,right=0) {
  const input=Buffer.alloc(25)
  for(const [i,v] of [seed,prior,0xfffffffe,0xfffffff1,left,right].entries())
    input.writeUInt32LE(v>>>0,i*4)
  input[24]=depth
  return input
}

export function verifyRecursiveRecords({all,directCompile,seedCompile,execute}) {
  let runs=0,errors=0,saved=0
  function check(src,data,build=true,walk=true,add=true,post=false,seven=build) {
    const wasm=directCompile(src,"wasm32")
    const control=data.map(input=>{
      try {return [input,execute(wasm,input)]}
      catch(e){if(!(e instanceof WebAssembly.RuntimeError))throw e;return [input,null]}
    })
    for(const target of all.filter(t=>t.endsWith("-arm64"))) {
      const image=Buffer.from(directCompile(src,target,{release:true}))
      assert(image.equals(seedCompile(src,target,{release:true})),target+" recursive seed")
      const tag=[target,src].join(" ")
      assert.equal(image.includes(Buffer.from([0xe3,0x7b,0xbf,0xa9])),build,"tree frame "+tag)
      assert.equal(image.includes(Buffer.from([0x43,0x3c,0x09,0x29])),seven,"tree stores "+tag)
      assert.equal(image.includes(Buffer.from([0x0e,0x3d,0x00,0x29])),walk,"walk "+tag)
      assert.equal(image.includes(Buffer.from([0x21,0x09,0x00,0x29])),add,"pair update "+tag)
      assert.equal(image.includes(Buffer.from([0x40,0x49,0xdf,0x4c])),post,"postorder "+tag)
      const app=machine(target,image),plain=machine(target,Buffer.from(directCompile(src,target)))
      for(const [input,reference] of control) {
        const opts={chunk:3,bufferBytes:25+3*8+4+255*12,dirtyStack:true,maxSteps:3500000}
        const expected=plain(input,opts),actual=app(input,opts)
        const key=target+" "+input.toString("hex")
        assert.equal(actual.status,expected.status,key)
        assert(actual.stdout.equals(expected.stdout),key+" output")
        assert(actual.buffers.equals(expected.buffers),key+" node triples and live length")
        if(reference) {
          assert.equal(actual.status,reference[0],key)
          assert(actual.stdout.equals(reference[1]),key+" wasm")
        } else {
          assert.equal(actual.status,71,key)
          ++errors
        }
        if(src===standard&&input[24]===7&&actual.status===0) {
          assert(actual.stackWritten<expected.stackWritten)
          assert(actual.steps<expected.steps)
          ++saved
        }
        ++runs
      }
    }
  }
  const normal=[]
  for(let i=0;i<9;i++)for(const seed of [0,3735928559,0xffffffff])
    normal.push(packet(i,i===7?0:i%3,seed))
  for(let n=246;n<=255;n++)normal.push(packet(3,n,37))
  // A shared subtree, reversed and non-contiguous links, invalid
  // child after a valid one, and a right link that must be ignored.
  for(const links of [[2,2],[7,1],[2,5],[1,257],[0,0xffffffff],[258,0],[3,0],[3,0xfffeffff]])
    normal.push(packet(3,2,0xffffff00,...links))
  check(standard,normal)
  const shorter=normal.filter((_,i)=>i%6===0)
  for(const [factor,a,b] of [[4,1000,95],[16,7,7],[0x80000000,81,4095]]) {
    const src=standard.replace("item*%2+%1","item*%"+factor+"+%"+a)
      .replace("item*%2+%2","item*%"+factor+"+%"+b)
      .replace("root-%1","root-1")
    check(src,shorter)
  }
  check(standard.replace("Node(item,a,b)","Node(item,b,a)"),shorter,false)
  check(standard.replace("d==0=>{","d==0=>{write 38;"),shorter,false)
  check(standard.replace("do walk(r.right);","write 39; do walk(r.right);"),shorter,true,false)
  check(standard.replace("a.lo+%l<l","a.lo+%l<h"),shorter,true,false,false)
  check(standard.replace("result=addPair","write 43;result=addPair"),shorter,true,false,false)
  const post=standard.slice(0,standard.indexOf("    each j<input"))+`
    first=make(input[12:le32],2);
    nodes.size->input[4:le32];
    n=make(input[0:le32],input[24]);
    print n;
    print walk(input[16:le32]);
    result=total[1]; print result.hi;print result.lo;
    0;
  }`
  const roots=[]
  for(const retained of [0,1,3,4,7]) {
    for(const k of [1,2,3,4,5,6,7,9,14,15,24,26,27,29,31,39,63,80,127])
      roots.push(packet(6,retained,0xfffef00d,k))
  }
  for(const k of [0,129,0x80000000,0xfffffffe])roots.push(packet(4,1,38,k))
  check(post,roots,true,true,false,true)
  check(post.replace("nodes[255]","nodes"),roots.slice(5,14),true,true,false,true)
  const changed=roots.slice(0,7)
  check(post.replace("print n;","nodes[2]->Node(5,0,0); print n;"),changed,true,true,false)
  check(post.replace("print n;","copy nodes[0..1] into nodes[2]; print n;"),changed,true,true,false)
  check(post.replace("  main={","  touch(edit rows:[Node])={rows[2]->Node(17,0,0);0;} main={")
    .replace("print n;","do touch(edit nodes); print n;"),changed,true,true,false)
  const checked=standard.replaceAll("item*%2+%","item*2+").replaceAll("d-%1","d-1")
  const edge=[]
  for(let depth=0;depth<=7;depth++) {
    const threshold=2**(32-depth)-2
    for(const delta of [-1,0,1,2,3])
      edge.push(packet(depth,depth===7?0:1,threshold+delta))
  }
  // 0x7fffffff has a valid left leaf. The right overflows
  // after that leaf has been appended.
  edge.push(packet(1,254,0x7fffffff),packet(1,255,0x7fffffff))
  check(checked,normal.concat(edge))
  check(standard.replace("nodes[255]","nodes[6]"),shorter,true,true,true,false,false)
  for(const [factor,a,b] of [[4,100,37],[8,3,3],[65536,1,2],[0x80000000,7,4095]]) {
    const src=checked.replace("item*2+1","item*"+factor+"+"+a)
      .replace("item*2+2","item*"+factor+"+"+b)
    check(src,shorter.concat([packet(1,0,0),packet(2,0,1),packet(2,0,0xffffffff)]),true,true,true,false,factor<0x80000000)
  }
  check(checked.replace("item*2+2","item*2+%2"),shorter,false)
  check(checked.replace("item*2+1","item*3+1"),shorter,false)
  assert(errors>0&&saved>0)
  console.log("ok ",runs,"recursive builds and visits,",errors,"capacity or link traps,",saved,"reduced stack profiles")
}
