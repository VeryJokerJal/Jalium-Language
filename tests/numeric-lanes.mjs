// Compare the low and high words of computed doubles, including guard
// failures on individual lanes and tails that take the ordinary scalar path.
import {strict as assert} from "node:assert"
import {readFileSync as read} from "node:fs"
import {machine} from "./isa/host.mjs"

const stdlib=read(new URL("../stdlib/Std.jalpkg",import.meta.url))
const source=`
buffer request[17];
buffer side[512]:u32;
buffer vals[256]:f64;
buffer ys[256]:f64;
buffer dst[256]:f64;
buffer counts[259]:u32;
buffer scales[257];
initialize(seed,d:f64) = {
    each i<256 {
        j=(seed+%i)*%27;
        vals[i]->f64.cast(j&63)*0.125+d;
        ys[i]->f64.cast(j)*0.125;
        counts[i]->j;
        scales[i]->j&255;
    }
    0;
}
data(seed,n,d:f64)? = {
    do initialize(seed,d);
    hash:=seed;
    each i<n {
        v=vals[i]+f64.cast(scales[i])/16.0;
        c=f64.cast(counts[i])/262144.0;
        ?x+c=v;
        hash->hash+%bits(x,1)+%bits(x)+%bits(vals[i]);
    }
    hash;
}
roots(seed,n,d:f64)? = {
    do initialize(seed,d);
    hash:=seed;
    each i<n {
        v=vals[i];
        each ?x^2=v { hash->hash+%bits(x)+%bits(x,1); }
    }
    hash;
}
mixed(seed,n,d:f64) = {
    do initialize(seed,d);
    hash:=seed;
    each i<n {
        v=vals[i];
        y=f64.sqrt(v-f64.cast(scales[i]))+v;
        hash->hash+%(bits(y)^bits(y,1))+%bits(v)+%bits(v,1);
    }
    hash;
}
affine(seed,n,d:f64)? = {
    hash:=seed;
    each i<n {
        v=f64.cast((seed+%i)&65535)/131072.0;
        ?x + d = v;
        hash->hash+%bits(x)+%bits(x,1);
    }
    hash;
}
square(seed,n,d:f64)? = {
    hash:=seed;
    each i<n {
        v=f64.cast(i)-d;
        each ?x^2=v {
            hash->hash+%bits(x)+%(bits(x,1)^i);
        }
    }
    hash;
}
quad(seed,n,d:f64)? = {
    hash:=seed;
    each i<n {
        b=f64.cast((seed-%i)&255)/16.0;
        each ?x^2+b*?x+d=0 {hash->hash+%bits(x)+%bits(x,1);}
    }
    hash;
}
permute(seed,n,d:f64)? = {
    hash:=seed;
    each i<n {
        c=f64.cast((seed+%i)&65535)/32768.0;
        each {?x+?y=d; ?x?y=c;} {
            hash->hash+%bits(x,1)+%bits(y);
        }
    }
    hash;
}
linear(seed,n,d:f64)? = {
    hash:=seed;
    each i<n {
        r=f64.cast((seed+%i)&2047)*0.0625;
        solve {?a+?b=3.0+r; ?a-?b=d;}
        hash->hash+%(bits(a,1)^bits(b))+%bits(a)+%bits(b,1);
    }
    hash;
}
triangle(seed,n)? = {
    hash:=seed;
    each i<n {
        x=seed+%i;
        a=0.375+f64.cast(x&31)/32.0;
        b=0.25+f64.cast((x*%17)&31)/32.0;
        c=0.125+f64.cast((x*%73)&31)/32.0;
        solve {?j+?k=a; ?k+?l=b; ?l+?j=c;}
        hash->hash+%bits(j,1)+%bits(k)+%bits(l,1);
    }
    hash;
}
arithmetic(seed,n,d:f64) = {
    hash:=seed;
    each i<n {
        j=(seed+%i)*%12345;
        x=f64.cast(i32.fromBits(j))/65536.0;
        y=f64.cast(j>>5)*0.0009765625;
        z=f64.sqrt((0.0-x)/d)+y*d;
        hash->hash+%(bits(z,1)^bits(z))+%bits(x)+%bits(y,1);
    }
    hash;
}
words(seed,n) = {
    hash:=seed;
    each i<n {
        j=seed+%i;
        x=f64.fromBits(j,(j<<20)^seed);
        y=f64.fromBits(bits(x,1),bits(x));
        z=(x-y)*y;
        hash->hash+%bits(z,1)+%bits(z)+%bits(x,1)+%bits(y,1);
    }
    hash;
}
interrupt(seed,n)? = {
    hash:=seed;
    each i<n {
        j=seed+%i;
        v=f64.fromBits(0,j<<20);
        ?x+v=2;
        hash->hash+%bits(x,1)+%bits(x);
    }
    hash;
}
escape(seed,n) = {
    hash:=seed;
    each i<n {
        x=f64.cast(i)/256.0;
        y=f64.sqrt(x+0.3125);
        hash->hash+%bits(y,1);
        hash>0x99999999=>hash;
    }
    hash;
}
depend(seed,n) = {
    hash:=seed;
    each i<n {
        x=f64.cast(hash+%i)/256.0;
        y=f64.sqrt(x+0.3125);
        hash->hash+%bits(y,1);
    }
    hash;
}
observed(seed,n) = {
    hash:=seed;
    each i<n {
        x=f64.cast(i)/256.0;
        y=f64.sqrt(x+0.3125);
        side[i]->hash;
        hash->hash+%bits(y,1);
    }
    n==0=>hash;
    hash^side[n-1];
}
separated(seed,n)? = {
    hash:=seed;
    each i<n {
        j=(seed+%i)*%0x9e3779b9;
        r=0.125+f64.cast((j^(j>>16))&65535)/524288.0;
        b= -7.125-r;
        c=r*7.125;
        each ?x^2+b*?x+c=0 {
            hash->hash+%bits(x,1)+%bits(x);
        }
    }
    hash;
}
circle(seed,n,d:f64)? = {
    hash:=seed;
    each i<n {
        j=(seed+%i)*%251;
        s=d+f64.cast(j&255)/256.0;
        t=2.0+f64.cast((j>>9)&1023)/1024.0;
        each { ?x-?y=s; ?x^2+?y^2=t; } {
            hash->hash+%(bits(x,1)^bits(y))+%bits(y,1)+%bits(x);
        }
    }
    hash;
}
circleEdge(seed,n,d:f64)? = {
    hash:=seed;
    each i<n {
        j=(seed+%i)*%27;
        s=f64.cast(j&63)/64.0;
        t=d+f64.cast(j&255)/128.0;
        each { ?x^2+?y^2=t; ?x+?y= -s; } {
            hash->hash+%(bits(x,1)^bits(y))+%bits(y,1)+%bits(x);
        }
    }
    hash;
}
separatedPair(seed,n)? = {
    hash:=seed;
    each i<n {
        j=(seed+%i)*%251;
        a=0.25+f64.cast(j&4095)/16384.0;
        b=4.0+f64.cast((j>>15)&65535)/131072.0;
        s=a+b; p=b*a;
        each { ?x+?y=s; ?x?y=p; } {
            hash->hash+%(bits(x,1)^bits(y))+%bits(y,1)+%bits(x);
        }
    }
    hash;
}
inexactPair(seed,n)? = {
    hash:=seed;
    each i<n {
        a=0.375+f64.cast((seed+%i)&0xfffff)/4294967296.0;
        b=31.972345;
        s=a+b; p=b*a;
        each { ?x+?y=s; ?x?y=p; } {
            hash->hash+%(bits(x)^bits(y,1))+%bits(y)+%bits(x,1);
        }
    }
    hash;
}
different(seed,n) = {
    hash:=seed;
    each i<n {
        a=0.125+f64.cast((seed+%i)&65535)/131072.0;
        h=(3.0-a)*0.5;
        x=h+f64.sqrt(h*h-3.0*a);
        y=3.0*a/x;
        hash->hash+%bits(x)+%bits(y,1)+%bits(y);
    }
    hash;
}
putAll(n)? = {
    each i<n {
        u=ys[i]; v=vals[i];
        solve { ?x+?y=u; ?x-?y=v; }
        dst[i]->x;
        vals[i]->y;
        side[i]->bits(x);
        scales[i]->bits(y,1)&255;
    }
    0;
}
capture(seed,n,d:f64) = {
    do initialize(seed,d);
    status=putAll(n) catch e=>e;
    print status;
    hash:=seed;
    each i<256 {
        // Mix in order and include untouched cells after an error.
        hash->hash*%31+%(bits(dst[i])^bits(vals[i],1));
        hash->hash*%31+%(bits(dst[i],1)^bits(vals[i]));
        hash->hash*%31+%(side[i]^scales[i]);
    }
    hash;
}
feedback(seed,n,d:f64) = {
    do initialize(seed,d);
    hash:=seed;
    each i<n {
        a=vals[i]+ys[i];
        vals[i]->a;
        b=vals[i]-0.75;
        hash->hash+%bits(b,1)+%bits(b);
    }
    hash;
}
special(seed,n,d:f64) = {
    do initialize(seed,d);
    each i<n {
        j=i+%seed;
        v=f64.fromBits(j,j<<20);
        dst[i]->f64.sqrt(v)+f64.cast(j);
    }
    hash:=seed;
    each i<256 {
        hash->hash*%31+%(bits(dst[i])^bits(dst[i],1));
    }
    hash;
}
periodic(seed,n,d:f64)? = {
    hash:=seed;
    each i<n {
        j=(seed+%i)*%73;
        x=f64.cast((j>>1)&15)/16.0-d;
        each ?r^2=x {
            hash->hash+%bits(r)+%bits(r,1);
        }
    }
    hash;
}
ordered(seed,n,d:f64)? = {
    hash:=d;
    each i<n {
        j=(seed+%i)*%2654435769;
        r=f64.cast((j^(j>>16))&65535)/65536.0;
        b=3.0+r;
        c=0.125+f64.cast(j>>16)/131072.0;
        each ?x^2+b*?x+c=0 {
            hash->hash+x;
        }
    }
    print bits(hash);
    bits(hash,1);
}
orderedTail(seed,n,d:f64)? = {
    hash:=d;
    each i<n {
        v=f64.cast((seed+%i)&63)-5.0;
        each ?x^2=v {
            hash->hash-x;
        }
    }
    print bits(hash);
    bits(hash,1);
}
orderedMix(seed,n,d:f64) = {
    hash:=d;
    each i<n {
        j=(seed+%i)*%27;
        x=f64.cast(j&65535)/32768.0;
        y=f64.cast(j>>16)/32768.0;
        hash->(hash*x-y)/(x+y);
    }
    print bits(hash);
    bits(hash,1);
}
carried(seed,n,d:f64) = {
    hash:=d;
    each i<n {
        j=(seed+%i)*%251;
        x=f64.cast(j&65535)/65536.0;
        y=f64.cast(j>>16)/65536.0;
        hash->hash+x+hash*y;
    }
    print bits(hash);
    bits(hash,1);
}
// The absolute-value mask on a positive operand is redundant, and
// the unit constant occurs on both sides of the long approximation.
power(seed,n)? = {
    hash:=seed;
    each i<n {
        j=(seed+%i)*%2654435769;
        k=j^(j>>16);
        v=1.0+f64.cast(k&65535)/65536.0;
        each ?x^3=v { hash->hash+%(bits(x)^bits(x,1)); }
    }
    hash;
}
powerEdges(seed,n,d:f64)? = {
    hash:=seed;
    each i<n {
        j=(seed+%i)*%27;
        v=d+f64.cast(j&15)/16.0;
        each ?x^1024=v { hash->hash+%(bits(x)^bits(x,1)); }
    }
    hash;
}
signedPower(seed,n,d:f64)? = {
    hash:=seed;
    each i<n {
        j=(seed+%i)*%41;
        v=d+f64.cast(j&31)/16.0;
        ?x^7=-v;
        hash->hash+%(bits(x)^bits(x,1));
    }
    hash;
}
coupled(seed,n)? = {
    hash:=seed;
    each i<n {
        k=(seed+%i)*%2654435769;
        j=k^(k>>16);
        a=2.0+f64.cast(j&65535)/32768.0;
        b=0.5+f64.cast((j*%40503)&65535)/65536.0;
        each { ?x^5+?y^6=a; ?x^5-?y^6=b; } {
            hash->hash+%(bits(x)^bits(y))+%(bits(x,1)*%73^bits(y,1));
        }
    }
    hash;
}
coupledEdges(seed,n,d:f64)? = {
    hash:=seed;
    each i<n {
        a=d+f64.cast((seed+%i)&15)*0.125;
        b=0.5+f64.cast(i&63)*0.0625;
        each { ?x^4095+?y^4096=a; ?x^4095-?y^4096=b; } {
            hash->hash+%bits(x)+%bits(y)+%(bits(x,1)^bits(y,1));
        }
    }
    hash;
}
four(seed,n)? = {
    hash:=seed;
    each i<n {
        a=2.0+f64.cast((i+%seed)&65535)/65536.0;
        each { ?x^2+?y^2=a; ?x^2-?y^2=1; } {
            hx=bits(x,1)+%(bits(x)>>31);
            hy=bits(y,1)+%(bits(y)>>31);
            hash->hash+%((hx*%0x9e3779b9)^(hy>>11)^(hy<<21));
        }
    }
    hash;
}
balanced(seed,n,d:f64) = {
    hash:=seed;
    each i<n {
        v=d+f64.cast(i^seed)*0.125;
        a=bits(v,1); b=bits(v)^i;
        hash->hash+%((a^3)^(b^4))+%((a^1)^(b^7))+%((a^3)^(b^6))+%((a^9)^(b^13));
    }
    hash;
}
unbalanced(seed,n,d:f64) = {
    hash:=seed;
    each i<n {
        v=d+f64.cast(i^seed)*0.125;
        x=bits(v,1)^bits(v)^i;
        hash->hash+%x+%(x^1)+%(x^2)+%(x^3)+%x+%(x^1);
    }
    hash;
}
toggles(seed,n,d:f64) = {
    hash:=seed;
    each i<n {
        v=d+f64.cast(i^seed)*0.125;
        x=bits(v,1)^0x80000000;
        a=(x+%seed)^0x80000000;
        b=(x-%i)^seed;
        c=((x*%13)^0x1fffffff)^(x*%172);
        y=(x&0x81234567)^(x|0x8fffffff);
        z=(x&0x7fffffff)^(x|0x71234567);
        hash->hash+%(a^b^c)+%(y^z)+%((x<<5)^(x>>27))+%bits(v);
    }
    hash;
}
main = {
    m=read into request[0..17];
    m!=17=>65;
    op=request[0]; seed=request[1:le32]; n=request[5:le32];
    d=f64.fromBits(request[9:le32],request[13:le32]);
    result={
        op==1=>affine(seed,n,d) catch e=>e;
        op==2=>square(seed,n,d) catch e=>e;
        op==3=>quad(seed,n,d) catch e=>e;
        op==4=>permute(seed,n,d) catch e=>e;
        op==5=>linear(seed,n,d) catch e=>e;
        op==6=>triangle(seed,n) catch e=>e;
        op==7=>arithmetic(seed,n,d);
        op==8=>words(seed,n);
        op==9=>interrupt(seed,n) catch e=>e;
        op==10=>escape(seed,n);
        op==11=>depend(seed,n);
        op==12=>observed(seed,n);
        op==13=>data(seed,n,d) catch e=>e;
        op==14=>roots(seed,n,d) catch e=>e;
        op==15=>mixed(seed,n,d);
        op==16=>separated(seed,n) catch e=>e;
        op==17=>separatedPair(seed,n) catch e=>e;
        op==18=>inexactPair(seed,n) catch e=>e;
        op==19=>different(seed,n);
        op==20=>capture(seed,n,d);
        op==21=>feedback(seed,n,d);
        op==22=>special(seed,n,d);
        op==23=>periodic(seed,n,d) catch e=>e;
        op==24=>ordered(seed,n,d) catch e=>e;
        op==25=>orderedTail(seed,n,d) catch e=>e;
        op==26=>orderedMix(seed,n,d);
        op==27=>carried(seed,n,d);
        op==28=>power(seed,n) catch e=>e;
        op==29=>powerEdges(seed,n,d) catch e=>e;
        op==30=>signedPower(seed,n,d) catch e=>e;
        op==31=>coupled(seed,n) catch e=>e;
        op==32=>coupledEdges(seed,n,d) catch e=>e;
        op==33=>four(seed,n) catch e=>e;
        op==34=>toggles(seed,n,d);
        op==35=>balanced(seed,n,d);
        op==36=>unbalanced(seed,n,d);
        op==37=>circle(seed,n,d) catch e=>e;
        circleEdge(seed,n,d) catch e=>e;
    };
    print result;
    0;
}`

export function verifyNumericLanes({all,directCompile,seedCompile,execute}) {
  const reference=directCompile(source,"wasm32",{stdlib})
  let checks=0
  const examples=[-1,0,-0,0.125,-0.25,1,2,4,16,128,-1000,1e-300,1e300,
                  Number.MIN_VALUE,Number.MAX_VALUE,Infinity,-Infinity,NaN]
  const cases=[]
  for(let op=1;op<=38;op++){
    for(const n of [0,1,2,3,15,16,17,18,31,32,33,65,127,256,257]){
      for(let j=0;j<examples.length;j++){
        if((op===31 || op===32) && n>65) continue
        const data=Buffer.alloc(17)
        data[0]=op
        data.writeUInt32LE(op===9?2047-j:Math.imul(j+71*n,0x9e3779b9)>>>0,1)
        data.writeUInt32LE(n,5)
        data.writeDoubleLE(examples[j],9)
        try {
          const [status,stdout]=execute(reference,data)
          cases.push([data,status,stdout])
        } catch(error) {
          if(!(error instanceof WebAssembly.RuntimeError && ((op>=13 && op<=15) || (op>=20 && op<=22)) && n>256))throw error
          cases.push([data,71,Buffer.alloc(0)])
        }
      }
    }
  }
  // The period of ((seed+i)*73 >>> 1) & 15 divides 32. Compare
  // very large bounds against an independent one-period calculation.
  // With a positive d, the first guard failure is deliberately left
  // to the smaller scalar-tail cases above.
  for(const seed of [0,17,0x80000001,0xffffffff]){
    const data=Buffer.alloc(17)
    data[0]=23
    data.writeUInt32LE(seed,1)
    data.writeDoubleLE(-1.0,9)
    const partial=[0],bits=Buffer.alloc(8)
    for(let i=0;i<32;i++){
      const v=((Math.imul(seed+i,73)>>>1)&15)/16+1
      let value=partial[i]
      for(const x of [Math.sqrt(v),-Math.sqrt(v)]){
        bits.writeDoubleLE(x)
        value=(value+bits.readUInt32LE(0)+bits.readUInt32LE(4))>>>0
      }
      partial.push(value)
    }
    for(const n of [63,64,65,0x7fffffff,0x80000000,0xffffffff]){
      const hash=(seed+Math.imul(n>>>5,partial[32])+partial[n&31])>>>0
      data.writeUInt32LE(n,5)
      cases.push([Buffer.from(data),0,Buffer.from(hash+"\n")])
    }
  }
  for(const target of all.filter(t=>t.endsWith("arm64"))){
    const options={release:true,stdlib}
    const code=Buffer.from(directCompile(source,target,options))
    if(seedCompile)assert(code.equals(Buffer.from(seedCompile(source,target,options))),target+" lane seed mismatch")
    const marker=Buffer.from([0x7d,0x0c,0x04,0x4e])
    let vectors=0
    for(let i=code.indexOf(marker);i>=0;i=code.indexOf(marker,i+4))vectors++
    assert(vectors>=25,target+" "+vectors+" numeric lane plans")
    assert(code.includes(Buffer.from([0xdd,0x1c,0x1c,0x4e])),target+" four lanes")
    assert(code.includes(Buffer.from([0xc0,0x23,0x7e,0x1e])),target+" ordered sum")
    const run=machine(target,code)
    for(const [data,status,out] of cases){
      const label=target+" "+data.toString("hex")
      let actual
      try{actual=run(data,{maxSteps:6000000})}
      catch(cause){throw new Error(label,{cause})}
      assert.equal(actual.status,status,label)
      assert.equal(actual.stdout.toString(),out.toString(),label)
      checks++
    }
  }
  checks+=verifyNumericCells({all,directCompile,seedCompile,execute})
  console.log("ok ",checks,"batched reductions, scalar tails, guards, exceptional floats and observable dependencies")
}

// When a reduction writes a small buffer on every iteration, the last
// committed group must be replayed, even just before an error. Observe
// both words of every value, including cells untouched by a partial call.
function verifyNumericCells({all,directCompile,seedCompile,execute}) {
  const src=`
    use Std.Polynomial as P;
    buffer packet[21];
    buffer a[5]:f64;
    buffer r[4]:f64;
    buffer h[4]:f64;
    buffer data[160]:f64;
    varying(seed,n)? noalloc = {
        s:=seed;
        each i<n {
            raw=(seed+%i)*%2654435769;
            k=raw^(raw>>16);
            a[2]->1.0+f64.cast(k&1023)/2048.0;
            a[1]-> -4.0-f64.cast((k>>10)&2047)/2048.0;
            a[0]->0.125+f64.cast(k>>21)/4096.0;
            d=P.roots(edit r,edit h,a[0..3])?;
            d!=2 or h[0]!=0.0 or h[1]!=0.0=>fail 90;
            s->s+%bits(r[0])+%bits(r[0],1)+%bits(r[1])+%bits(r[1],1);
        }
        s;
    }
    // Path changes while writing the coefficients, before any output.
    edge(seed,n,stop,bad:f64)? = {
        s:=seed;
        each i<n {
            z=f64.cast((i+%seed)&15)/32.0+0.125;
            q={i!=stop=>3.0*z;bad;}; a[1]->q;
            a[2]-> -3.0-z;
            a[3]->1.0;
            d=P.roots(edit r[1..3],edit h[1..3],a[1..4])?;
            s->s+%d+%bits(r[1],1)+%bits(r[2])+%bits(h[1])+%bits(h[2],1);
        }
        s;
    }
    // A coefficient is initialized to a literal but can be overwritten
    // before the loop. A failed entry test must run the original loop.
    monic(seed,n,bad:f64)? = {
        a[2]->1.0;
        when (seed&1)!=0 { a[2]->bad; }
        s:=seed;
        each i<n {
            z=f64.cast((i+%seed)&15)/32.0+0.125;
            a[0]->3.0*z; a[1]-> -3.0-z;
            d=P.roots(edit r,edit h,a[0..3])?;
            s->s+%d+%bits(r[0],1)+%bits(r[1])+%bits(h[0])+%bits(h[1],1);
        }
        s;
    }
    step(edit out:[f64],v:[f64],i,stop)? = {
        i==stop=>fail 74;
        x=v[1]*v[0];
        out[0]->x;
        i+%1==stop=>fail 78;
        out[1]->x+v[1];
        5;
    }
    interrupt(seed,n,stop,bad:f64)? = {
        a[0]->bad;
        s:=seed;
        each i<n {
            a[1]->f64.cast((i+%seed)&63)*0.5;
            d=step(edit r,a[0..2],i,stop)?;
            s->s+%d+%bits(r[0],1)+%bits(r[1]);
        }
        s;
    }
    cycle(seed,n)={
        s:=seed;
        each i<n {
            v=f64.cast((i+%seed)&15)*0.125;
            r[0]->v+1.0;
            a[1]->r[0]*r[0];
            // This last write is deliberately non-periodic.
            h[1]->f64.cast(i)+v;
            s->s+%bits(a[1],1);
        }
        s;
    }
    aliasing(seed,n)={
        s:=seed;
        each i<n {
            x=data[i]+1.0;
            data[1]->x*0.5;
            s->s+%bits(data[1],1);
        }
        s;
    }
    carry(seed,n)={
        s:=seed;
        each i<n {
            r[2]->r[2]*0.5+f64.cast(i);
            s->s+%bits(r[2],1);
        }
        s;
    }
    main={
        size=read into packet[0..21];
        size!=21=>65;
        op=packet[0];seed=packet[1:le32];n=packet[5:le32];stop=packet[9:le32];
        bad=f64.fromBits(packet[13:le32],packet[17:le32]);
        each i<5 {a[i]->f64.cast(i)+5.0;}
        each i<4 {r[i]->f64.cast(i)+9.0;h[i]->f64.cast(i)+14.0;}
        each i<160 {data[i]->f64.cast(i)*0.125;}
        s={
            op==0=>varying(seed,n) catch e=>e;
            op==1=>edge(seed,n,stop,bad) catch e=>e;
            op==2=>monic(seed,n,bad) catch e=>e;
            op==3=>interrupt(seed,n,stop,bad) catch e=>e;
            op==4=>cycle(seed,n);
            op==5=>aliasing(seed,n);
            carry(seed,n);
        };
        print s;
        each i<5 {print bits(a[i]);print bits(a[i],1);}
        each i<4 {print bits(r[i]);print bits(r[i],1);print bits(h[i]);print bits(h[i],1);}
        print bits(data[1]);print bits(data[1],1);
        0;
    }`
  const reference=directCompile(src,"wasm32",{stdlib})
  const cases=[]
  const add=(op,seed,n,stop,bad)=>{
    const input=Buffer.alloc(21)
    input[0]=op
    input.writeUInt32LE(seed>>>0,1)
    input.writeUInt32LE(n,5)
    input.writeUInt32LE(stop,9)
    input.writeDoubleLE(bad,13)
    const [status,stdout]=execute(reference,input)
    assert.equal(status,0)
    cases.push([input,stdout])
  }
  const specials=[0,-0,1,4,7,0.125,1e-300,1e300,Number.MIN_VALUE,
                  Number.MAX_VALUE,-3,Infinity,-Infinity,NaN]
  for(const n of [0,1,3,4,7,8,15,16,17,19,20,31,32,33,47,48,49,63,64,65,128,141,159,160]){
    for(const op of [0,4,5,6])add(op,Math.imul(n+3,0x9e3779b9),n,0,0)
    for(const seed of [7,8])add(2,seed,n,0,specials[n%specials.length])
  }
  for(const [j,value] of specials.entries()){
    add(2,1,64,0,value)
    for(const stop of [0,1,3,4,7,8,9,16,19,28,31,32,33,34,35,36,37,38,39,40,41,42,100]){
      for(const op of [1,3])add(op,j+stop,41,stop,value)
    }
  }
  // Cross through a double root and the adjacent representable
  // discriminants, both in the vector prefix and in its scalar tail.
  for(const stop of [0,7,16,33,39,40]){
    const z=((stop+12)&15)/32+0.125
    const b=Buffer.alloc(8)
    b.writeDoubleLE(((3+z)*0.5)**2)
    const center=b.readBigUInt64LE()
    for(const delta of [-1n,0n,1n]){
      b.writeBigUInt64LE(center+delta)
      add(1,12,41,stop,b.readDoubleLE())
    }
  }
  // A periodic reduction can fold up to 2^32-1 iterations. Its final
  // writes still have to be evaluated at the original indices. Derive
  // the hash from one short period, then reconstruct the two nonperiodic
  // words from the true last index (the high half matters above 2^31).
  for(const op of [2,4]){
    for(const seed of [0,26,0xfffffffe]){
      const data=Buffer.alloc(21)
      data[0]=op
      data.writeUInt32LE(seed,1)
      const short=n=>{
        data.writeUInt32LE(n,5)
        const [status,out]=execute(reference,data)
        assert.equal(status,0)
        return out.toString().trim().split("\n").map(Number)
      }
      const period=short(16)[0]-seed
      for(const n of [0x7fffffff,0x80000000,0xfffffff0,0xfffffffd,0xffffffff]){
        const values=short(16+(n&15))
        values[0]=(values[0]+Math.imul((n>>>4)-1,period))>>>0
        if(op===4){
          const f=Buffer.alloc(8),i=n-1
          f.writeDoubleLE(i+((i+seed)&15)*0.125)
          values[17]=f.readUInt32LE()
          values[18]=f.readUInt32LE(4)
        }
        data.writeUInt32LE(n,5)
        cases.push([Buffer.from(data),Buffer.from(values.join("\n")+"\n")])
      }
    }
  }
  let checks=0
  for(const target of all.filter(t=>t.endsWith("arm64"))){
    const options={release:true,stdlib}
    const code=Buffer.from(directCompile(src,target,options))
    if(seedCompile)assert(code.equals(Buffer.from(seedCompile(src,target,options))),target)
    const run=machine(target,code),replays=Array(7).fill(0)
    for(const [data,expected] of cases){
      const label=target+" cells "+data.toString("hex")
      let result
      try{result=run(data,{maxSteps:4000000,profile:true})}
      catch(cause){throw new Error(label,{cause})}
      const op=data[0],n=data.readUInt32LE(5),stop=data.readUInt32LE(9)
      assert.equal(result.status,0,label)
      assert.equal(result.stdout.toString(),expected.toString(),label)
      if(result.profile.replays)replays[op]++
      if(op===0||op===4||op>=5)
        assert.equal(result.profile.replays??0,n>=16&&op<5?1:0,label)
      if(op===1||op===3)assert.equal(result.profile.replays??0,stop>=(op===1?4:5)?1:0,label)
      if(op===2&&n>=16){
        const hit=!(data[1]&1)||data.readDoubleLE(13)===1.0
        assert.equal(result.profile.replays??0,hit?1:0,label)
      }
      checks++
    }
    assert(replays.slice(0,5).every(Boolean),target+" "+replays)
  }
  return checks
}
