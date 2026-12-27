// Minimal x86-64 processor for Jalium validation. Operands are registers or
// complemented memory offsets. All addresses remain full-width JS integers.
export function runX64(m) {
  const {ram,view,profile,base,start,limit,r,load64,store64,written,maxSteps}=m
  let pc=m.entry-base,steps=0,carry=false,zero=false,sign=false,overflow=false,backward=false
  const xmm=new Uint8Array(16*16),lanes=new DataView(xmm.buffer)
  let rex,width,reg,group
  function s8(){ return view.getInt8(pc++) }
  function s32(){ const x=view.getInt32(pc,true);pc+=4;return x }
  // Most registers contain a u32 or an exactly representable address.
  // Preserve the other 64-bit patterns across POP, PUSH and register moves.
  function word(at) {
    const value=load64(at)
    return Number.isSafeInteger(value)?value:view.getBigInt64(at,true)
  }
  function putWord(at,value) {
    if(typeof value==="bigint")view.setBigInt64(at,value,true)
    else store64(at,value)
  }
  function addr(lea=false) {
    const spec=ram[pc++], mod=spec>>6, rm=spec&7
    group=spec>>3&7
    reg=group+(rex&4?8:0)
    const index=rm+(rex&1?8:0)
    if(mod===3)return index
    // A 32-bit LEA discards all high bits, including the carry from
    // scaling its index. Mask before multiplication to avoid JS rounding.
    const narrow=lea&&width===4
    let value
    if(rm===4) {
      const sib=ram[pc++],i=(sib>>3&7)+(rex&2?8:0)
      const b=(sib&7)+(rex&1?8:0)
      value=mod===0 && (sib&7)===5 ? s32():narrow?get(b,4):r[b]
      if(i!==4)value+=(narrow?get(i,4):r[i])*(1<<(sib>>6))
    } else if(mod===0 && rm===5) {
      const relative=s32()
      value=base+pc+relative
    } else value=narrow?get(index,4):r[index]
    if(mod===1)value+=s8()
    if(mod===2)value+=s32()
    if(lea)return value
    const at=value-base
    if(at<0 || at>=ram.length)throw Error("unmapped address 0x"+value.toString(16))
    return ~at
  }
  function get(x,n=width) {
    if(x>=0) {
      if(n===8)return r[x]
      const low=typeof r[x]==="bigint"?Number(BigInt.asUintN(32,r[x])):r[x]
      return n===4?low>>>0:low&(n===2?65535:255)
    }
    const at=~x
    if(profile&&at>=profile.stack)profile.stackLoad+=n
    return n===8?word(at):n===4?view.getUint32(at,true):n===2?view.getUint16(at,true):ram[at]
  }
  function set(x,value,n=width) {
    if(x>=0) {
      if(n>=4)r[x]=n===8?value:value>>>0
      else {
        const unit=n===2?65536:256
        const low=value&(unit-1)
        r[x]=typeof r[x]==="bigint" ? (r[x]&-BigInt(unit))|BigInt(low)
          : Math.floor(r[x]/unit)*unit+low
      }
    } else {
      const at=~x
      written(at,n)
      if(n===8)putWord(at,value)
      else if(n===4)view.setUint32(at,value,true)
      else if(n===2)view.setUint16(at,value,true)
      else ram[at]=value
    }
  }
  // A u32 occupies the low half of a stack slot. Stale high bytes can
  // form a bit pattern that cannot round-trip through a JS number.
  // Preserve every byte for memory-to-memory stack transfers.
  function moveSlot(dest,src) {
    if(src<0||src+8>ram.length)throw Error("unmapped stack source")
    if(profile&&src>=profile.stack)profile.stackLoad+=8
    written(dest,8)
    ram.copyWithin(dest,src,src+8)
  }
  function push(value) {
    r[4]-=8
    const at=r[4]-base
    written(at,8)
    putWord(at,value)
  }
  function pop() {
    if(profile)profile.stackLoad+=8
    const value=word(r[4]-base)
    r[4]+=8
    return value
  }
  // Keep wide bit patterns precise without changing ordinary addresses.
  function word64(bits) {
    const v=BigInt.asIntN(64,bits)
    return Number.isSafeInteger(Number(v))?Number(v):v
  }
  function flags(v,n=width) {
    const x=n===8?v:n===4?v>>>0:v&255
    zero=x===0||x===0n
    sign=n===8?x<0:n===4?(x|0)<0:x>=128
    return x
  }
  function condition(k) {
    switch(k) {
      case 0:return overflow
      case 1:return !overflow
      case 2:return carry
      case 3:return !carry
      case 4:return zero
      case 5:return !zero
      case 6:return carry||zero
      case 7:return !carry&&!zero
      case 8:return sign
      case 9:return !sign
      case 12:return sign!==overflow
      case 13:return sign===overflow
      case 14:return sign!==overflow||zero
      case 15:return sign===overflow&&!zero
      default:throw Error("unsupported x86 condition "+k)
    }
  }
  function alu(op,to,right) {
    const left=get(to)
    const incoming=op===2&&carry?1:0
    let value
    if(width===8 && (op===0 || op===2)) { // ADD and ADC, including wide loop reductions
      const a=BigInt.asUintN(64,BigInt(left)),b=BigInt.asUintN(64,BigInt(right))
      const total=a+b+BigInt(incoming)
      const signed=BigInt.asIntN(64,a)+BigInt.asIntN(64,b)+BigInt(incoming)
      carry=total>0xffffffffffffffffn
      overflow=signed!==BigInt.asIntN(64,signed)
      set(to,flags(word64(total)))
      return
    }
    if(width===8 && (op===1 || op===4 || op===6 || op===8)) {
      carry=overflow=false
      const a=BigInt(left),b=BigInt(right)
      const result=flags(word64(op===1 ? a|b : op===6 ? a^b : a&b))
      if(op!==8)set(to,result)
      return
    }
    if(width===8 && (op===5 || op===7)) {
      const a=BigInt.asUintN(64,BigInt(left)),b=BigInt.asUintN(64,BigInt(right))
      const signed=BigInt.asIntN(64,a)-BigInt.asIntN(64,b)
      overflow=signed!==BigInt.asIntN(64,signed)
      carry=a<b
      const result=flags(word64(signed))
      if(op===5)set(to,result)
      return
    }
    if(width===4)right>>>=0
    if(width===1)right&=255
    switch(op) {
      case 0:case 2: // ADD, ADC
        value=left+right+incoming
        carry=width===8?(left<0&&right<0 || (left<0||right<0)&&value>=0):value>=2**(width*8)
        break
      case 1:value=left|right;carry=false;break
      case 4:case 8:value=width===8?Number(BigInt(left)&BigInt(right)):left&right;carry=false;break
      case 5:case 7:
        value=left-right
        // A failed Linux syscall is a negative JS integer, but CMP and
        // an unsigned branch see the upper end of the u64 range.
        carry=width===8 && (left<0)!==(right<0) ? left>=0 : left<right
        break
      case 6:value=left^right;carry=false;break
      default:throw Error("unsupported arithmetic group "+op)
    }
    // Derive narrow signed overflow from sign extension.
    overflow=false
    if(width<8 && (op===0||op===2||op===5||op===7)) {
      const shift=32-width*8
      const a=left<<shift>>shift, b=right<<shift>>shift
      const exact=op===0||op===2?a+b+incoming:a-b
      overflow=exact!==(exact<<shift>>shift)
    }
    const result=flags(value)
    if(op<7)set(to,result)
  }
  function call(target) {
    if(profile)profile.calls++
    if(target>=start && target<limit) {
      push(base+pc)
      pc=target-base
    } else m.invoke(target)
  }
  while(!m.done) {
    m.pc=base+pc
    if(++steps>maxSteps)throw Error("instruction limit exceeded")
    if(m.pc<start||m.pc>=limit)throw Error("branch outside code")
    let op=ram[pc++]
    let small=op===0x66
    // REP and MOVDQU share a prefix. Consume it only for SIMD transfers.
    const repeat=(op===0xf3||op===0xf2)&&ram[pc+Number(ram[pc]>=0x40&&ram[pc]<0x50)]===0x0f?op:0
    if(small||repeat)op=ram[pc++]
    rex=0
    if(op>=0x40 && op<0x50){rex=op;op=ram[pc++]}
    width=rex&8?8:small?2:4
    if(op===0x0f)op=0x100+ram[pc++]
    if(repeat===0xf3&&op===0x1b8) { // POPCNT
      if(m.popcnt===false)throw Error("POPCNT is unavailable")
      const other=addr()
      let bits=BigInt.asUintN(width*8,BigInt(get(other))),count=0
      for(;bits;bits&=bits-1n)count++
      set(reg,count)
      zero=count===0
      sign=overflow=carry=false
      if(profile)profile.popcounts=(profile.popcounts||0)+1
      continue
    }
    if(repeat && op!==0x16f && op!==0x17f) {
      const other=addr(),double=repeat===0xf2
      if(other<0)throw Error("expected register scalar float operand")
      const val=i=>double?lanes.getFloat64(i*16,true):lanes.getFloat32(i*16,true)
      const x=val(reg),y=val(other)
      if(op===0x12c&&width===8) { // CVTTSS2SI/CVTTSD2SI r64, xmm
        const v=Number.isFinite(y)&&y>=-(2**63)&&y<2**63?BigInt(Math.trunc(y)):-(1n<<63n)
        set(reg,word64(v))
        continue
      }
      let result
      if(op===0x12a)result=width===8?Number(get(other,8)):get(other,4)|0
      else if(op===0x151)result=Math.sqrt(y)
      else if(op===0x158)result=x+y
      else if(op===0x15c)result=x-y
      else if(op===0x159)result=x*y
      else if(op===0x15e)result=x/y
      else if(op===0x1c2) {
        const mode=ram[pc++]
        if(![0,1,2,4].includes(mode))throw Error("unknown CMP predicate")
        const ok=mode===0?x===y:mode===1?x<y:mode===2?x<=y:x!==y
        xmm.fill(ok?255:0,reg*16,reg*16+(double?8:4))
        continue
      } else throw Error("unsupported scalar SSE operation "+op.toString(16))
      if(double)lanes.setFloat64(reg*16,result,true)
      else lanes.setFloat32(reg*16,result,true)
      continue
    }
    if(repeat===0xf3) {
      if(op!==0x16f&&op!==0x17f)throw Error("unsupported F3 SIMD instruction")
      const operand=addr()
      if(operand>=0||(~operand)+16>ram.length)throw Error("invalid MOVDQU address")
      const offset=~operand
      if(op===0x16f) {
        xmm.set(ram.subarray(offset,offset+16),reg*16)
        if(profile&&offset>=profile.stack)profile.stackLoad+=16
      } else {
        written(offset,16)
        ram.set(xmm.subarray(reg*16,reg*16+16),offset)
      }
      continue
    }
    if(!small&&(op===0x112||op===0x113||op===0x117)) { // MOVLPS / MOVHPS
      const other=addr(),at=~other
      if(other>=0||at+8>ram.length)throw Error("invalid half-vector address")
      if(op===0x112){
        if(profile&&at>=profile.stack)profile.stackLoad+=8
        xmm.set(ram.subarray(at,at+8),reg*16)
      }else{
        const off=reg*16+(op===0x117?8:0)
        written(at,8)
        ram.set(xmm.subarray(off,off+8),at)
      }
      continue
    }
    if(op===0x1a2) { // CPUID.1 provides three independent feature bits in ECX.
      if(r[0]!==1)throw Error("unsupported CPUID leaf")
      if(profile)profile.cpuid=(profile.cpuid||0)+1
      r[0]=0x6a1
      r[3]=0x0800
      r[1]=(m.ssse3===false?1:513)|(m.pclmul===false?0:2)|(m.popcnt===false?0:0x800000)
      r[2]=0x07808111
      continue
    }
    // Register MOVAPS, ANDPS, ANDNPS, ORPS and XORPS have the same
    // bit semantics as MOVDQA and the corresponding integer operations.
    if(!small&&!repeat&&ram[pc]>=0xc0&&(op===0x128||op>=0x154&&op<=0x157)) {
      op=op===0x128?0x16f:[0x1db,0x1df,0x1eb,0x1ef][op-0x154]
      small=true
    }
    if(small&&op===0x13a&&ram[pc]===0x44) { // PCLMULQDQ
      if(m.pclmul===false)throw Error("PCLMULQDQ is unavailable")
      pc++
      const other=addr(),sel=ram[pc++]
      if(other<0)throw Error("expected two prefix registers")
      const dst=reg*16
      const x=lanes.getBigUint64(dst+(sel&1)*8,true)
      const y=lanes.getBigUint64(other*16+((sel>>4)&1)*8,true)
      // Independent long multiplication. Only XOR contributes to each bit.
      let product=0n
      for(let i=0n;i<64n;i++)if(y>>i&1n)product^=x<<i
      lanes.setBigUint64(dst,product,true)
      lanes.setBigUint64(dst+8,product>>64n,true)
      if(profile)profile.products=(profile.products||0)+1
      continue
    }
    if(small&&op===0x1d7) { // PMOVMSKB
      const other=addr()
      if(other<0)throw Error("expected packed byte register")
      let mask=0
      for(let i=0;i<16;i++)mask|=(xmm[16*other+i]>>7)<<i
      set(reg,mask,4)
      continue
    }
    if(small&&op===0x138&&ram[pc]===0) { // PSHUFB
      if(m.ssse3===false)throw Error("SSSE3 is unavailable")
      pc++
      const other=addr()
      if(other<0)throw Error("expected byte mask register")
      if(profile)profile.byteShuffles=(profile.byteShuffles||0)+1
      const x=reg*16,y=other*16,src=xmm.slice(x,x+16)
      for(let j=0;j<16;j++){
        const i=xmm[y+j]
        xmm[x+j]=i&128?0:src[i&15]
      }
      continue
    }
    if(small&&(op===0x160||op===0x161||op===0x162||op===0x168||op===0x169||op===0x16a||
              op===0x16c||op===0x16d||op===0x167)) {
      const other=addr()
      if(other<0)throw Error("expected packed register")
      const x=reg*16,y=other*16
      if(op===0x167){ // PACKUSWB saturates signed words before narrowing.
        const out=new Uint8Array(16)
        for(let i=0;i<16;i++)
          out[i]=Math.min(255,Math.max(0,lanes.getInt16((i<8?x:y)+2*(i&7),true)))
        xmm.set(out,x)
      }else{ // PUNPCKL/H, read both sources before updating either.
        const n=op>=0x16c?8:1<<(op&3),off=(op>=0x16c?op&1:op&8)?8:0
        const a=xmm.slice(x+off,x+off+8),b=xmm.slice(y+off,y+off+8)
        for(let i=0;i<8;i+=n){
          xmm.set(a.subarray(i,i+n),x+2*i)
          xmm.set(b.subarray(i,i+n),x+2*i+n)
        }
      }
      continue
    }
    if(small&&op===0x1c4) { // PINSRW loads exactly one 16-bit source.
      const other=addr(),lane=ram[pc++]&7
      lanes.setUint16(reg*16+2*lane,get(other,2),true)
      continue
    }
    if(small&&op===0x173) { // PSLLDQ / PSRLDQ
      const other=addr(),count=Math.min(16,ram[pc++])
      if(other<0||group!==7&&group!==3)throw Error("expected byte shift")
      const x=other*16
      if(group===7)xmm.copyWithin(x+count,x,x+16-count).fill(0,x,x+count)
      else xmm.copyWithin(x,x+count,x+16).fill(0,x+16-count,x+16)
      continue
    }
    if(small&&op===0x172) { // PSLLD / PSRAD immediate
      const other=addr(),count=ram[pc++]
      if(other<0||group!==6&&group!==4)throw Error("expected doubleword shift")
      for(let j=16*other;j<16*other+16;j+=4) {
        const v=lanes.getInt32(j,true)
        lanes.setUint32(j,group===4?v>>Math.min(31,count):count>=32?0:v<<count,true)
      }
      continue
    }
    if(small&&op===0x1fd) { // PADDW
      const other=addr()
      if(other<0)throw Error("expected packed word register")
      for(let j=0;j<16;j+=2){
        const a=reg*16+j,b=other*16+j
        lanes.setUint16(a,lanes.getUint16(a,true)+lanes.getUint16(b,true),true)
      }
      continue
    }
    if(small&&(op===0x174||op===0x1fc||op===0x1f8||op===0x164)) { // PCMPEQB / PADDB / PSUBB / PCMPGTB
      const other=addr()
      if(other<0)throw Error("expected register byte vector operand")
      const x=reg*16,y=other*16
      for(let j=0;j<16;j++){
        const a=xmm[x+j],b=xmm[y+j]
        const greater=(a<<24)>(b<<24)
        xmm[x+j]=op===0x1fc?a+b:op===0x1f8?a-b:(op===0x164?greater:a===b)?255:0
      }
      continue
    }
    if(small&&(op===0x1c5||op===0x171||op===0x175||op===0x16f||op===0x1da||op===0x1de)) {
      const other=addr()
      if(other<0)throw Error("expected SSE2 register")
      const x=reg*16,y=other*16
      if(op===0x1c5) { // PEXTRW to a general register, zero-extended.
        set(reg,lanes.getUint16(y+2*(ram[pc++]&7),true),4)
      } else if(op===0x171) { // PSRLW / PSLLW immediate
        if(group!==2&&group!==6)throw Error("unsupported packed shift")
        const shift=ram[pc++]
        for(let j=0;j<16;j+=2){
          const v=lanes.getUint16(y+j,true)
          lanes.setUint16(y+j,shift>=16?0:group===6?v<<shift:v>>>shift,true)
        }
      } else if(op===0x175) { // PCMPEQW
        for(let j=0;j<16;j+=2)
          lanes.setUint16(x+j,lanes.getUint16(x+j,true)===lanes.getUint16(y+j,true)?65535:0,true)
      } else if(op===0x16f)xmm.copyWithin(x,y,y+16) // MOVDQA
      else { // PMINUB / PMAXUB
        if(profile)profile.vectorMinMax=(profile.vectorMinMax||0)+1
        const select=op===0x1da?Math.min:Math.max
        for(let j=0;j<16;j++)xmm[x+j]=select(xmm[x+j],xmm[y+j])
      }
      continue
    }
    if(small&&op===0x1ef&&ram[pc]<0xc0) { // PXOR from an aligned plane
      const at=~addr(),x=reg*16
      if((at&15)||at+16>ram.length)throw Error("invalid packed XOR address")
      if(profile&&at>=profile.stack)profile.stackLoad+=16
      for(let i=0;i<16;i++)xmm[x+i]^=ram[at+i]
      continue
    }
    if(small&&(op===0x1ef||op===0x1f6||op===0x1fe||op===0x1d4||op===0x170||op===0x17e||op===0x16e||
              op===0x1db||op===0x1df||op===0x1eb||op===0x1fa)) {
      const other=addr()
      if(other<0&&op!==0x16e&&op!==0x17e)throw Error("expected register SIMD operand")
      const x=reg*16,y=other*16
      if(op===0x16e) { // MOVD from memory or a register clears the upper bits.
        if(width!==2)throw Error("unexpected MOVD width")
        xmm.fill(0,x,x+16)
        lanes.setUint32(x,get(other,4),true)
      } else if(op===0x1ef || op===0x1db || op===0x1df || op===0x1eb) { // PXOR, PAND, PANDN, POR
        for(let j=0;j<16;j++) {
          const a=xmm[x+j],b=xmm[y+j]
          xmm[x+j]=op===0x1ef?a^b:op===0x1db?a&b:op===0x1df?~a&b:a|b
        }
      } else if(op===0x1f6) { // PSADBW
        if(profile)profile.byteSums=(profile.byteSums||0)+1
        for(let j=0;j<16;j+=8) {
          let sum=0
          for(let k=j;k<j+8;k++)sum+=Math.abs(xmm[x+k]-xmm[y+k])
          lanes.setUint32(x+j,sum,true)
          lanes.setUint32(x+j+4,0,true)
        }
      } else if(op===0x1d4) { // PADDQ
        for(let j=0;j<16;j+=8)
          lanes.setBigUint64(x+j,lanes.getBigUint64(x+j,true)+lanes.getBigUint64(y+j,true),true)
      } else if(op===0x1fe || op===0x1fa) { // PADDD or PSUBD
        for(let j=0;j<16;j+=4) {
          const a=lanes.getUint32(x+j,true),b=lanes.getUint32(y+j,true)
          lanes.setUint32(x+j,op===0x1fe?a+b:a-b,true)
        }
      } else if(op===0x170) { // PSHUFD, including equal source and destination
        const pattern=ram[pc++],src=xmm.slice(y,y+16)
        for(let j=0;j<4;j++) {
          const i=(pattern>>(2*j)&3)*4
          xmm.set(src.subarray(i,i+4),x+4*j)
        }
      } else if(width===8)set(other,word64(lanes.getBigUint64(x,true)),8) // MOVQ
      else set(other,lanes.getUint32(x,true),4) // MOVD
      continue
    }
    if(profile) {
      profile.peak=Math.max(profile.peak,profile.entrySP-r[4])
      if(op>=0xb8&&op<0xc0)profile.immMoves++
      if(op===0xc7||op===0xc6) {
        if(ram[pc]>=0xc0)profile.immMoves++
        else profile.memMoves++
      }
      if(op===0x88||op===0x89||op===0x8b) {
        if(ram[pc]>=0xc0)profile.regMoves++
        else profile.memMoves++
      }
    }
    let x,y,v
    if(op>=0x180&&op<=0x18f || op>=0x70&&op<=0x7f) {
      const delta=op>255?s32():s8()
      if(condition(op&15))pc+=delta
    } else if(op>=0x190&&op<=0x19f) {
      set(addr(),Number(condition(op&15)),1)
    } else if(op>=0xb8&&op<0xc0) {
      if(width===8) {v=load64(pc);pc+=8}
      else v=s32()
      set((op&7)+(rex&1?8:0),v)
    } else if(op>=0x90&&op<=0x97) {
      const i=(op&7)+(rex&1?8:0)
      if(i!==0) {
        if(profile)profile.exchanges++
        x=get(0)
        set(0,get(i))
        set(i,x)
      }
    } else if(op>=0x1c8&&op<=0x1cf) {
      if(width!==4)throw Error("unsupported bswap width")
      const i=(op&7)+(rex&1?8:0)
      v=get(i)
      set(i,(v>>>24)|(v>>>8&0xff00)|(v<<8&0xff0000)|(v<<24))
    } else if(op>=0x50&&op<0x60) {
      const i=(op&7)+(rex&1?8:0)
      if(op<0x58)push(r[i]);else r[i]=pop()
    } else switch(op) {
      case 0xa8:width=1;alu(8,0,s8());break
      case 0xa9:alu(8,0,s32());break
      case 0x3c:width=1;alu(7,0,s8());break
      case 0x3d:alu(7,0,s32());break
      case 0x05:case 0x0d:case 0x25:case 0x2d:case 0x35:alu(op>>3,0,s32());break
      case 0x81:case 0x83:case 0x80:
        if(op===0x80)width=1
        x=addr();alu(group,x,op===0x81?s32():s8());break
      case 0x32: // XOR AL, byte ptr [base + scaled index + offset]
        width=1
        x=addr()
        if(x>=0||reg!==0||rex!==0x41)throw Error("unexpected byte XOR operands")
        alu(6,reg,get(x));break
      case 0x03:case 0x0b:case 0x23:case 0x2b:case 0x33:case 0x3b:
        x=addr();alu(op>>3,reg,get(x));break
      case 0x00:case 0x08:case 0x20:case 0x28:case 0x30:
        // Byte operations in the guest and the private memory service.
        width=1
        x=addr()
        if(!rex&&(reg>=4||x>=4))throw Error("unsupported high byte register")
        alu(op>>3,x,get(reg))
        break
      case 0x01:case 0x09:case 0x21:case 0x29:case 0x31:case 0x39:case 0x85:
        x=addr()
        if(op===0x85&&width===8) {flags(get(x)===get(reg)?get(x):get(x)&get(reg));carry=false}
        else alu(op===0x85?8:op>>3,x,get(reg))
        break
      case 0x86:
        if(rex||ram[pc++]!==0xc4)throw Error("unexpected byte exchange")
        v=get(0,2)
        set(0,v<<8|v>>>8,2)
        break
      case 0x8a:x=addr();set(reg,get(x,1),1);break
      case 0x84:width=1;x=addr();alu(8,x,get(reg));break
      case 0x89:case 0x88:x=addr();if(op===0x88)width=1;set(x,get(reg));break
      case 0x142:case 0x143:case 0x144:case 0x145:case 0x146:case 0x147:
        x=addr();if(condition(op&15))set(reg,get(x));break
      case 0x8b:case 0x1b6:case 0x1b7:
        x=addr();set(reg,get(x,op===0x1b6?1:op===0x1b7?2:width));break
      case 0x63: // MOVSXD r64, r/m32
        if(width!==8)throw Error("expected a 64-bit MOVSXD")
        x=addr();set(reg,get(x,4)|0);break
      case 0x8d:x=addr(true);set(reg,x);break
      case 0xc7:case 0xc6:x=addr();if(op===0xc6)width=1;set(x,op===0xc6?s8():width===2?(pc+=2,view.getUint16(pc-2,true)):s32());break
      case 0xff:
        x=addr()
        if(group===0||group===1)set(x,flags(get(x)+(group===0?1:-1)))
        else if(group===2)call(get(x,8))
        else if(group===4)pc=get(x,8)-base
        else if(group===6&&x<0) {r[4]-=8;moveSlot(r[4]-base,~x)}
        else if(group===6)push(get(x,8))
        else throw Error("unexpected FF/"+group)
        break
      case 0x8f:
        x=addr()
        if(x<0){moveSlot(~x,r[4]-base);r[4]+=8}
        else set(x,pop(),8)
        break
      case 0x99: // CQO
        if(width!==8)throw Error("unexpected CDQ")
        set(2,BigInt.asIntN(64,BigInt(get(0)))<0n?-1:0)
        break
      case 0xf6: // TEST r/m8, imm8 (including R11B)
        width=1;x=addr()
        if(group!==0)throw Error("unexpected F6/"+group)
        alu(8,x,s8());break
      case 0xf7:
        x=addr()
        if(group===2&&width===4){set(x,~get(x));break} // NOT leaves flags intact
        if(group===0&&width===4){alu(8,x,s32());break} // TEST r/m32, imm32
        if(group===4&&width===4) {
          const product=BigInt(get(0,4))*BigInt(get(x,4))
          set(0,Number(product&0xffffffffn));set(2,Number(product>>32n))
          carry=overflow=product>0xffffffffn
          break
        }
        if(group===3){ // NEG
          const value=BigInt.asUintN(width*8,BigInt(get(x)))
          carry=value!==0n
          overflow=value===1n<<BigInt(width*8-1)
          set(x,flags(width===8?word64(-value):-Number(value)))
          break
        }
        if(width===8 && (group===6||group===7)) {
          if(profile)profile.divides64=(profile.divides64??0)+1
          const as=group===7?BigInt.asIntN:BigInt.asUintN
          const n=as(128,(BigInt(get(2))<<64n)|BigInt.asUintN(64,BigInt(get(0))))
          const d=as(64,BigInt(get(x)))
          if(!d||as(64,n/d)!==n/d)throw Error("hardware divide exception")
          set(0,word64(n/d));set(2,word64(n%d));break
        }
        if(group!==6)throw Error("unexpected F7/"+group)
        y=get(x)
        if(!y)throw Error("division by zero")
        v=get(2,4)*2**32+get(0,4)
        set(0,Math.floor(v/y));set(2,v%y);break
      case 0xd1: // SHR r/m32,1 supplies carry to CMOVB and zero to JNZ.
        x=addr()
        if(group!==5||width!==4)throw Error("unexpected one-bit shift")
        v=get(x)
        carry=(v&1)!==0
        overflow=(v>>>31)!==0
        set(x,flags(v>>>1))
        break
      case 0xc1:case 0xd3:
        x=addr();y=op===0xc1?s8():get(1,1)
        if(group===1 && width===4){set(x,get(x)>>>y|get(x)<<(32-y));break}
        if(group!==4&&group!==5)throw Error("unexpected shift")
        // SHR followed by JNZ tests the shifted value, not the
        // preceding XOR. A masked count of zero preserves all flags.
        y&=width===8?63:31
        if(!y){set(x,get(x));break}
        if(width===8) {
          const value=BigInt.asUintN(64,BigInt(get(x))),count=BigInt(y)
          const result=word64(group===4?value<<count:value>>count)
          carry=!!((value>>(group===4?64n-count:count-1n))&1n)
          if(y===1)overflow=group===4?(result<0)!==carry:!!(value>>63n)
          set(x,flags(result))
        } else {
          const value=get(x), result=group===4?value<<y:value>>>y
          if(width===4){
            carry=!!((value>>>(group===4?32-y:y-1))&1)
            if(y===1)overflow=group===4?(result<0)!==carry:!!(value>>>31)
            flags(result)
          }
          set(x,result)
        }
        break
      case 0x1ab: { // BTS addresses a bit string using a signed bit index.
        const ref=addr()
        if(ref>=0||width!==4)throw Error("expected a memory bit string")
        const index=get(reg,4)|0,at=~ref+4*(index>>5)
        if(at<0||at+4>ram.length)throw Error("invalid bit address")
        const before=get(~at),bit=1<<(index&31)
        carry=(before&bit)!==0
        set(~at,before|bit)
        break
      }
      case 0x1bd: // BSR
        if(width!==4)throw Error("unsupported BSR width")
        x=get(addr());zero=x===0
        if(!zero)set(reg,31-Math.clz32(x))
        break
      case 0x1bc: // BSF, low nonzero bit of the first decimal digit.
        if(width!==4)throw Error("unsupported BSF width")
        x=get(addr());zero=x===0
        if(!zero)set(reg,31-Math.clz32(x&-x))
        break
      case 0x1af:case 0x6b:case 0x69:
        x=addr()
        y=op===0x1af?get(reg):op===0x6b?s8():s32()
        if(width===8) {
          const product=BigInt.asIntN(64,BigInt(get(x)))*BigInt.asIntN(64,BigInt(y))
          carry=overflow=product!==BigInt.asIntN(64,product)
          set(reg,word64(product))
        } else set(reg,Math.imul(get(x),y))
        break
      case 0x68:push(s32());break
      case 0x6a:push(s8());break
      case 0xc9:r[4]=r[5];r[5]=pop();break
      case 0xc2:case 0xc3:
        x=op===0xc2?view.getUint16(pc,true):0
        pc=pop()-base;r[4]+=x;break
      case 0xe8:x=s32();call(base+pc+x);break
      case 0xeb:case 0xe9:x=op===0xeb?s8():s32();pc+=x;break
      case 0x105:carry=m.syscall(r[0]);break
      case 0xfc:case 0xfd:backward=op===0xfd;break
      case 0xf3:
        x=ram[pc++]
        y=x===0xa4||x===0xaa ? 1 : x===0xab ? 4 : x===0x48 && ram[pc++]===0xa5 ? 8 : 0
        if(!y)throw Error("unexpected REP")
        v=backward?-y:y
        if(r[1]*y>ram.length)throw Error("invalid REP count")
        if(profile&&x!==0xaa&&y!==4&&r[6]-base>=profile.stack)profile.stackLoad+=r[1]*y
        if(r[1])written(r[7]-base+(backward?(1-r[1])*y:0),r[1]*y)
        while(r[1]) {
          if(y===4)view.setUint32(r[7]-base,get(0,4),true)
          else if(y===1)ram[r[7]-base]=x===0xaa?r[0]&255:ram[r[6]-base]
          else ram.copyWithin(r[7]-base,r[6]-base,r[6]-base+8)
          r[7]+=v
          if(x!==0xaa&&y!==4)r[6]+=v
          r[1]--
        }
        break
      default:throw Error("unsupported x64 instruction "+op.toString(16))
    }
  }
  return steps
}
