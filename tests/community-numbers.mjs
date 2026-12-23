// Cross-check fixed-width printing, complement and ordering against a
// separate exact-integer implementation, including both extrema of every
// width. The arguments travel through functions to exercise dynamic I/O.
export function verifyCommunityNumbers(run) {
  let state=0x5e61a99d
  function word() {
    state=(Math.imul(state,22695477)+1)>>>0
    return BigInt(state)
  }
  const rand=()=>word()|(word()<<32n)|(word()<<64n)|(word()<<96n)
  const text=x=>String(x)+"\n"
  let decl="",body="",out=""
  for(const width of [8,16,32,64,128])for(const signed of [false,true]) {
    const type=(signed?"i":"u")+width
    const cast=signed?BigInt.asIntN:BigInt.asUintN
    const as=x=>cast(width,x)
    const limit=1n<<BigInt(width-(signed?1:0))
    const values=[signed?-limit:0n,limit-1n,as(-1n),0n,1n,as(1n<<32n),
                  as((1n<<64n)-1n),as(1n<<96n),as(rand()),as(rand())]
    decl+="show"+type+"(a:"+type+")={print a;print ~a;0;}\n"
    for(const x of new Set(values)) {
      body+="do show"+type+"("+x+");\n"
      out+=text(x)+text(as(~x))
    }
  }
  run("integer formatting",decl+"main={"+body+"0;}",out,0,null,Buffer.alloc(0))
  for(const signed of [true,false]) {
    const kind=signed?"i64":"u64"
    const as=x=>(signed?BigInt.asIntN:BigInt.asUintN)(64,x)
    const top=1n<<63n
    const edges=[0n,1n,-1n,top-1n,top,top+1n,1n<<32n,-(1n<<32n)]
    const pairs=edges.flatMap(a=>edges.map(b=>[a,b]))
    for(let i=0;i<96;i++)pairs.push([rand(),rand()])
    const n=pairs.length,bytes=Buffer.alloc(n*16)
    let expected=""
    pairs.forEach(([first,second],i)=>{
      const a=as(first),b=as(second)
      bytes.writeBigUInt64LE(BigInt.asUintN(64,a),16*i)
      bytes.writeBigUInt64LE(BigInt.asUintN(64,b),16*i+8)
      expected+=text((a===b?1:0)|(a!==b?2:0)|(a<b?4:0)|(a<=b?8:0)|(a>b?16:0)|(a>=b?32:0))
    })
    const src=`buffer b[${bytes.length}];
      test(a:${kind},x:${kind})={
        v:=0;
        when a==x {v->v|1;} when a!=x {v->v|2;}
        when a<x {v->v|4;} when a<=x {v->v|8;}
        when a>x {v->v|16;} when a>=x {v->v|32;}
        v;
      }
      main={size=read into b[0..b.size];assert size==b.size;
        each i<${n} {
          p=i*16;
          a=${kind}.fromBits(b[p:le32],b[p+4:le32]);
          x=${kind}.fromBits(b[p+8:le32],b[p+12:le32]);
          print test(a,x);
        }
        0;
      }`
    run(kind+" comparisons",src,expected,0,null,bytes)
  }
  console.log("ok  ten integer types and 1,920 exact signed/unsigned comparison results")
}
