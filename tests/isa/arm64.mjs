// Decode the AArch64 integer, branch, scalar/SIMD memory and ABI instructions
// used by the raw seeds and compiler back end. Reject unknown instructions.
export function runArm(m) {
  const {r,view,profile,load64,store64,written,base,start,limit,maxSteps}=m
  let pc=m.entry, steps=0, zero=false, carry=false, negative=false, overflow=false
  // Preserve every byte through SIMD loads and stores. A JS number
  // cannot represent arbitrary 64-bit payloads.
  const vectors=new Uint8Array(32*16)
  const lanes=new DataView(vectors.buffer),permute=new Uint8Array(16)
  let fpcr=0
  function floatLane(offset,size,value) {
    if(Number.isNaN(value)&&(fpcr&0x02000000)) {
      if(size===8)lanes.setBigUint64(offset,0x7ff8000000000000n,true)
      else lanes.setUint32(offset,0x7fc00000,true)
    } else if(size===8)lanes.setFloat64(offset,value,true)
    else lanes.setFloat32(offset,value,true)
  }
  function vector(load,reg,ptr,size) {
    const at=ptr-base,slot=reg*16
    if(at<0 || at+size>m.ram.length)throw Error("vector outside memory")
    if(load) {
      if(profile&&at>=profile.stack)profile.stackLoad+=size
      else if(profile)profile.vectorLoadBytes=(profile.vectorLoadBytes??0)+size
      vectors.set(m.ram.subarray(at,at+size),slot)
      if(size<16)vectors.fill(0,slot+size,slot+16)
    } else {
      written(at,size)
      m.ram.set(vectors.subarray(slot,slot+size),at)
    }
  }
  const read = i => i===31 ? 0 : r[i]
  // Integer homes normally retain just their word result. Preserve
  // a product exactly until the last wide guard or a register write.
  // The normal register file uses Numbers for addresses and u32s.
  // Retain high words of integer pairs across BFI, divide and MSUB.
  const high=new Uint32Array(32)
  let split=0
  const readX=i=>(split&(1<<i))?(BigInt(high[i])<<32n)|BigInt(read(i)>>>0)
    :BigInt.asUintN(64,BigInt(read(i)))
  function writeX(i,bits) {
    if(i===31)return
    // Fall back to the ordinary register representation as soon as a
    // wide result fits exactly. Addresses and wall-clock quotients may
    // exceed 32 bits even when the original operand needed two words.
    const value=Number(BigInt.asIntN(64,bits))
    if(Number.isSafeInteger(value)){write(i,value);return}
    write(i,Number(bits&0xffffffffn))
    high[i]=Number(BigInt.asUintN(64,bits)>>32n)
    split|=1<<i
  }
  let productReg=-1,fullProduct=0n
  const writeSP = (i,x) => {
    if(productReg===i)productReg=-1
    split&=~(1<<i)
    r[i]=x
  }
  const write=(i,x)=>{if(i!==31)writeSP(i,x)}
  function condition(n) {
    switch(n) {
      case 0:return zero
      case 1:return !zero
      case 2:return carry
      case 3:return !carry
      case 4:return negative
      case 5:return !negative
      case 6:return overflow
      case 7:return !overflow
      case 8:return carry && !zero
      case 9:return !carry || zero
      case 10:return negative===overflow
      case 11:return negative!==overflow
      case 12:return !zero && negative===overflow
      case 13:return zero || negative!==overflow
      case 14:return true
      default:throw Error("unsupported condition "+n)
    }
  }
  function arithmetic(wide,sub,flags,left,right) {
    if(!wide) {left>>>=0;right>>>=0}
    const result=sub ? left-right : left+right
    const value=wide ? result : result>>>0
    if(flags) {
      const signed=sub?(left|0)-(right|0):(left|0)+(right|0)
      overflow=!wide && (signed>0x7fffffff || signed< -0x80000000)
      zero=value===0
      // The model holds signed syscall errors in a JS number. Preserve
      // their u64 order for the carry bit of SUBS, CMP and ADDS.
      if(wide)carry=sub?((left<0)!==(right<0)?left<0:left>=right)
        :(left<0&&right<0 || (left<0||right<0)&&result>=0)
      else carry=sub?left>=right:result>=2**32
      negative=wide?result<0:(value|0)<0
    }
    return value
  }
  function memory(load,reg,ptr,size) {
    const at=ptr-base
    if(load) {
      if(profile&&at>=profile.stack)profile.stackLoad+=size
      const x=size===8?load64(at):size===4?view.getUint32(at,true):size===2?view.getUint16(at,true):view.getUint8(at)
      if(size===8&&!Number.isSafeInteger(x))writeX(reg,view.getBigUint64(at,true))
      else write(reg,x)
    } else {
      const x=read(reg)
      written(at,size)
      if(size===8&&(split&(1<<reg)))view.setBigUint64(at,readX(reg),true)
      else if(size===8)store64(at,x)
      else if(size===4)view.setUint32(at,x,true)
      else if(size===2)view.setUint16(at,x,true)
      else view.setUint8(at,x)
    }
  }
  while(!m.done) {
    m.pc=pc
    if(++steps>maxSteps)throw Error("instruction limit exceeded")
    if(pc<start||pc>=limit||pc%4)throw Error("branch outside code")
    const w=view.getUint32(pc-base,true)
    const dst=w&31, a=w>>>5&31, b=w>>>16&31, c=w>>>10&31
    const wide=w>=0x80000000, top=w>>>24, origin=pc
    if(profile) {
      if(w===0xd53b4400)profile.floatRegions=(profile.floatRegions||0)+1
      if(w===0x6eba87de)profile.replays=(profile.replays??0)+1
      profile.peak=Math.max(profile.peak,profile.entrySP-r[31])
      // MOV register aliases are ORR with the zero register or ADD #0
      // to/from SP. Count move-wide immediates separately.
      if(((w&0x7fe0ffe0)===0x2a0003e0) ||
         ((w&0x7ffffc00)===0x11000000 && (dst===31||a===31)))profile.regMoves++
      if((top&0x1f)===0x12 && (w&0x00800000))profile.immMoves++
      if((top&0xfc)===0x94 || top===0xd6 && (w>>>21&3)===1)profile.calls++
    }
    pc+=4
    if(w===0xd53b4400)write(0,fpcr) // MRS X0, FPCR
    else if(w===0xb2670001)write(1,read(0)|0x02000000)
    else if(w===0xd51b4401||w===0xd51b4400)fpcr=read(dst)
    else if((top&0xfc)===0x14 || (top&0xfc)===0x94) {
      if(wide)r[30]=pc
      pc=origin+((w<<6)>>4)
    } else if(top===0x54) {
      if(condition(w&15))pc=origin+(((w<<8)>>13)*4)
    } else if((top&0x7e)===0x34) {
      const value=wide?(split&(1<<dst)?Number(readX(dst)!==0n):read(dst)):read(dst)>>>0
      if((value!==0)===!!(top&1))pc=origin+(((w<<8)>>13)*4)
    } else if ((top&0x7e)===0x36) {
      const bit=(wide?32:0)+(w>>>19&31)
      const set=bit===63 ? read(dst)<0 : !!(Math.floor(read(dst)/2**bit)&1)
      if(set===!!(top&1))pc=origin+(((w<<13)>>18)*4)
    } else if((top&0x9f)===0x10 || (top&0x9f)===0x90) {
      const value=((w<<8)>>13)*4+(w>>>29&3)
      write(dst,wide?Math.floor(origin/4096)*4096+value*4096:origin+value)
    } else if((w&0xffe07c1f)>>>0===0xeb20401f) { // CMP Xn,Wm,UXTW/SXTW
      const extend=w&0x8000?read(b)|0:read(b)>>>0
      if(a===productReg||(split&(1<<a))){
        const left=a===productReg?fullProduct:readX(a)
        const right=BigInt.asUintN(64,BigInt(extend))
        const diff=BigInt.asIntN(64,left)-BigInt.asIntN(64,right)
        zero=left===right
        carry=left>=right
        negative=BigInt.asIntN(64,diff)<0n
        overflow=diff!==BigInt.asIntN(64,diff)
      }else arithmetic(true,true,true,read(a),extend)
    } else if((w&0xfffffc00)>>>0===0xb3607c00) { // BFI Xd,Xn,#32,#32
      writeX(dst,(BigInt(read(a)>>>0)<<32n)|BigInt(read(dst)>>>0))
    } else if((w&0xfffffc00)>>>0===0xd360fc00) {
      write(dst,Number(readX(a)>>32n))
    } else if((w&0xffe0fc1f)>>>0===0xeb00001f) { // CMP Xn,Xm
      const lhs=readX(a),rhs=readX(b)
      const signed=BigInt.asIntN(64,lhs)-BigInt.asIntN(64,rhs)
      zero=lhs===rhs;carry=lhs>=rhs
      negative=BigInt.asIntN(64,signed)<0n
      overflow=signed!==BigInt.asIntN(64,signed)
    } else if((w&0xffe0fc00)>>>0===0xda000000) { // SBC Xd, Xn, Xm
      writeX(dst,readX(a)-readX(b)-(carry?0n:1n))
    } else if((w&0xffe08000)>>>0===0x9b008000) { // MSUB Xd,Xn,Xm,Xa
      writeX(dst,readX(c)-readX(a)*readX(b))
    } else if((w&0xffe0f800)>>>0===0x9ac00800) { // UDIV and SDIV
      if(profile)profile.divides64=(profile.divides64??0)+1
      const as=w&1024?BigInt.asIntN:BigInt.asUintN
      const lhs=as(64,readX(a)),rhs=as(64,readX(b))
      const bits=rhs?lhs/rhs:0n
      if((split&((1<<a)|(1<<b)))||!Number.isSafeInteger(Number(bits)))writeX(dst,bits)
      else write(dst,Number(bits))
    } else if((w&0xffe0fc00)>>>0===0x8b202000) {
      writeSP(dst,r[a]+(read(b)&65535)) // ADD Xd, Xn, Wm, UXTH
    } else if((w&0xffe0e000)>>>0===0x8b204000&&(w>>>10&7)<=4) {
      writeSP(dst,r[a]+(read(b)>>>0)*2**(w>>>10&7)) // ADD Xd, Xn, Wm, UXTW #shift
    } else if((w&0xffe0e000)>>>0===0x8b200000 && (w>>>10&7)<=4) {
      // ADD Xd, Xn, Wm, UXTB #shift
      writeSP(dst,r[a]+((read(b)&255)<<(w>>>10&7)))
    } else if((w&0xbfe0fc00)>>>0===0x0b202000) { // ADD or SUB Wd, Wn, Wm, UXTH
      const value=arithmetic(false,top&64,false,r[a],read(b)&65535)
      writeSP(dst,value)
    } else if((top&0x1f)===0x11 || (top&0x1f)===0x0b) {
      const flags=top&32, immediate=top&16
      const left=immediate?r[a]:read(a)
      const shift=w>>>10&63, mode=w>>>22&3
      if(!immediate && (mode>1 || mode && wide || !wide && shift>=32))throw Error("unsupported add shift")
      const right=immediate?(w>>>10&4095)*(w&0x400000?4096:1)
        :mode===1?read(b)>>>shift:read(b)*2**shift
      if(wide && split && (split&((1<<a)|(immediate?0:1<<b)))) {
        const lhs=immediate&&a===31?BigInt(r[31]):readX(a)
        const rhs=immediate?BigInt(right):BigInt.asUintN(64,readX(b)<<BigInt(shift))
        const sub=top&64,total=lhs+(sub?-rhs:rhs)
        const signed=BigInt.asIntN(64,lhs)+(sub?-1n:1n)*BigInt.asIntN(64,rhs)
        const value=BigInt.asIntN(64,total)
        if(flags) {
          carry=sub?lhs>=rhs:total>0xffffffffffffffffn
          overflow=signed!==value;negative=value<0n;zero=value===0n
        }
        if(dst!==31)writeX(dst,value)
        else if(immediate&&!flags)writeSP(31,Number(value))
      } else {
        const value=arithmetic(wide,top&64,flags,left,right)
        if(dst!==31 || immediate&&!flags)writeSP(dst,value)
      }
    } else if((w&0xffe08000)===0x13800000 && a===b) {
      const x=read(a),s=(w>>>10)&31
      write(dst,(x>>>s|x<<(32-s))>>>0)
    } else if((w&0xffe0ffe0)>>>0===0x2a2003e0 || (w&0xffe083e0)>>>0===0x2a6003e0) { // MVN Wd, Wm[, LSR #s]
      write(dst,~(read(b)>>>c)>>>0)
    } else if((w&0xffc0fc00)>>>0===0x6a000000) { // ANDS or BICS, unshifted Wm
      const right=(w&0x00200000)?~read(b):read(b)
      const result=(read(a)&right)>>>0
      zero=result===0;negative=(result|0)<0;carry=false;overflow=false
      write(dst,result)
    } else if((w&0xffe0fc00)===0x2a200000) { // ORN Wd, Wn, Wm
      write(dst,(read(a)|~read(b))>>>0)
    } else if((w&0xffe0fc00)===0x0a200000) { // BIC Wd, Wn, Wm
      write(dst,(read(a)&~read(b))>>>0)
    } else if((top===0x0a||top===0x2a||top===0x4a) && !(w&0x00a08000)) {
      const right=(w&0x00400000)?read(b)>>>c:read(b)<<c
      write(dst,(top===0x4a?read(a)^right:top===0x2a?read(a)|right:read(a)&right)>>>0)
    } else if((top&0x1f)===0x0a && (!(w&0x00a0fc00) || !wide && (w&0x00e08000)===0x00c00000)) {
      const left=read(a),x=read(b),s=(w>>>10)&31
      const right=(w&0x00c00000)===0x00c00000?(x>>>s|x<<(32-s))>>>0:x
      if(wide && a===31 && (top&0x60)===0x20) {
        if(split&(1<<b))writeX(dst,readX(b))
        else write(dst,right)
      }
      else if(wide && (top&0x60)===0x20)writeX(dst,readX(a)|readX(b))
      else {
        const v=(top&0x40)?left^right:(top&0x20)?left|right:left&right
        write(dst,v>>>0)
      }
    } else if((w&0xfffffc1f)>>>0===0xf260001f) { // TST Xn, #0x100000000
      const value=read(a)
      if(!Number.isSafeInteger(value)||value<0)throw Error("imprecise packed tag")
      zero=(Math.floor(value/0x100000000)&1)===0
      negative=carry=overflow=false
    } else if((top===0x12 || top===0x32 || top===0x52 || top===0x72) && !(w&0x00c00000)) {
      // DecodeBitMasks for 32-bit AND/ORR/EOR/ANDS. Reconstruct and rotate
      // one element, then double it until all 32 bits are populated.
      const field=w>>>10&63, size=1<<(31-Math.clz32(~field&63))
      const ones=(field&(size-1))+1, rotate=b&(size-1)
      if(size<2 || ones===size)throw Error("invalid logical immediate")
      const bits=2**ones-1
      let mask=(bits>>>rotate | bits<<(size-rotate)) & (0xffffffff>>>(32-size))
      for(let width=size;width<32;width*=2)mask|=mask<<width
      const x=read(a)
      const result=(top===0x32 ? x|mask : top===0x52 ? x^mask : x&mask)>>>0
      if(top===0x72){
        zero=result===0;negative=(result|0)<0;carry=false;overflow=false
      }
      write(dst,result)
    } else if((top&0x1f)===0x12 && (w&0x00800000)) {
      const shift=(w>>>21&3)*16, imm=(w>>>5&65535)*2**shift
      const kind=top&0x60
      if(wide && kind===0x60 && shift===32 && r[dst]>=0 && r[dst]<=0xffffffff) {
        write(dst,r[dst]+imm)
        continue
      }
      if(wide && kind===0x40 && shift>=32){
        writeX(dst,BigInt(imm))
        continue
      }
      if(shift>=32)throw Error("unsupported move width")
      if(kind===0x60)write(dst,((r[dst]&~(65535<<shift))|imm)>>>0)
      else if(kind===0x40)write(dst,imm)
      else if(kind===0)write(dst,wide?~imm:~imm>>>0)
      else throw Error("unsupported wide move")
    } else if((w&0xffe08000)>>>0===0x9ba00000) {
      // The compiler supplies a zero-extended word as the addend.
      // XZR gives the UMULL alias. Keep all bits through the check.
      const product=BigInt(read(a)>>>0)*BigInt(read(b)>>>0)+BigInt(read(c))
      if(c!==31&&profile)profile.longMadds=(profile.longMadds??0)+1
      const use=view.getUint32(pc-base,true)
      write(dst,Number(product&0xffffffffn))
      if(use===0xd360fc01+dst*32){
        if(++steps>maxSteps)throw Error("instruction limit exceeded")
        write(1,Number(product>>32n))
        pc+=4
      }else if((use&0xffe0ffff)>>>0===0xeb20401f+dst*32){
        productReg=dst
        fullProduct=product
      }else throw Error("unsupported use of UMADDL")
    } else if((w&0xffe08000)>>>0===0x9b000000) {
      const value=read(a)*read(b)+read(c)
      if(!Number.isSafeInteger(value))throw Error("imprecise MADD")
      write(dst,value)
    } else if(top===0x1b) {
      const product=Math.imul(read(a),read(b))
      write(dst,(read(c)+(w&0x8000?-product:product))>>>0)
    } else if((w&0xfffffc00)===0x5ac00400 || (w&0xfffffc00)===0x5ac00800) {
      const x=read(a)>>>0, swapped=((x&0xff00ff)<<8 | (x>>>8&0xff00ff))>>>0
      write(dst,w&0x800 ? (swapped<<16|swapped>>>16)>>>0 : swapped)
    } else if((w&0xffff0000)>>>0===0x92400000) { // AND Xd, Xn, low contiguous bit mask
      const n=(w>>>10&63)+1
      if(n===64)throw Error("invalid logical immediate")
      writeX(dst,BigInt.asUintN(n,readX(a)))
    } else if(top===0x33) { // BFM, including BFI and BFXIL
      const high=w>>>10&63, low=w>>>16&63
      if(high>31 || low>31)throw Error("unsupported bitfield move")
      const shift=high<low?32-low:0, cut=high<low?0:low
      const mask=(0xffffffff>>>(31-high+cut))<<shift
      write(dst,((read(dst)&~mask)|((read(a)>>>cut)<<shift&mask))>>>0)
    } else if((w&0xfffffc00)===0x5ac00000) { // RBIT Wd, Wn
      const n=read(a)
      let value=0
      for(let i=0;i<32;i++)value=(value<<1)|((n>>>i)&1)
      write(dst,value>>>0)
    } else if((w&0xfffffc00)===0x5ac01000) { // CLZ Wd, Wn
      write(dst,Math.clz32(read(a)))
    } else if((w&0xffc00000)>>>0===0xd3400000) { // UBFM Xd, Xn, #immr, #imms
      const high=w>>>10&63,low=w>>>16&63
      const clipped=BigInt.asUintN(high+1,readX(a))
      writeX(dst,high<low?clipped<<BigInt(64-low):clipped>>BigInt(low))
    } else if(top===0x53) {
      const high=w>>>10&63, low=w>>>16&63
      if(high>31 || low>31)throw Error("unsupported bitfield")
      const operand=read(a)>>>0
      const field=high<low ? (operand & (0xffffffff>>>(31-high)))<<(32-low)
        : (operand>>>low) & (0xffffffff>>>(31-high+low))
      write(dst,field>>>0)
    } else if((w&0x7fe00000)===0x1ac00000) {
      const left=read(a)>>>0,right=read(b)>>>0
      const op=w>>>10&63
      if(op!==2 && op!==8 && op!==9)throw Error("unsupported arithmetic")
      if(wide && op===2)write(dst,read(b)?Math.floor(read(a)/read(b)):0)
      else write(dst,(op===2?left/right:op===8?left<<right:left>>>right)>>>0)
    } else if((w&0xffe0fc00)>>>0===0x1a000000) { // ADC Wd,Wn,Wm
      write(dst,(read(a)+read(b)+(carry?1:0))>>>0)
    } else if((w&0xffe0fc00)>>>0===0x5a000000) { // SBC Wd,Wn,Wm
      write(dst,(read(a)-read(b)-(carry?0:1))>>>0)
    } else if((w&0xffe00c00)>>>0===0x5a800400) { // CSNEG Wd,Wn,Wm,cond
      write(dst,(condition(w>>>12&15)?read(a):-read(b))>>>0)
    } else if((w&0xffe00410)>>>0===0xfa400000) { // CCMP Xn, Xm or #imm5, #nzcv, cond
      if(condition(w>>>12&15)){
        const lhs=readX(a),rhs=w&0x800?BigInt(b):readX(b)
        const signed=BigInt.asIntN(64,lhs)-BigInt.asIntN(64,rhs)
        zero=lhs===rhs;carry=lhs>=rhs
        negative=BigInt.asIntN(64,signed)<0n
        overflow=signed!==BigInt.asIntN(64,signed)
      }else{
        negative=!!(w&8);zero=!!(w&4);carry=!!(w&2);overflow=!!(w&1)
      }
    } else if((w&0xffe00c10)>>>0===0xba400800) { // CCMN Xn, #imm5, #nzcv, cond
      if(condition(w>>>12&15)) {
        const operand=readX(a),total=operand+BigInt(b)
        const signed=BigInt.asIntN(64,operand)+BigInt(b)
        const result=BigInt.asIntN(64,total)
        carry=total>0xffffffffffffffffn;overflow=result!==signed
        negative=result<0n;zero=result===0n
      } else {
        negative=!!(w&8);zero=!!(w&4);carry=!!(w&2);overflow=!!(w&1)
      }
    } else if((w&0xbfe00410)>>>0===0x3a400000) { // CCMP/CCMN Wn, Wm or #imm5, #nzcv, cond
      if(condition(w>>>12&15))arithmetic(false,!!(w&0x40000000),true,read(a),w&0x800 ? b : read(b))
      else {
        negative=!!(w&8);zero=!!(w&4);carry=!!(w&2);overflow=!!(w&1)
      }
    } else if((w&0x7fe00800)===0x1a800000) {
      const value=condition(w>>>12&15)?read(a):read(b)+(w>>>10&1)
      write(dst,wide?value:value>>>0)
    } else if((w&0xffe0fc1f)>>>0===0xf8a04804) { // PRFM PLDL3KEEP, [Xn, Wm, UXTW]
      const at=r[a]+(read(b)>>>0)-base
      if(at<0||at>=m.ram.length)throw Error("prefetch outside image")
      if(profile)profile.prefetches=(profile.prefetches??0)+1
    } else if((w&0xffe0fc1b)>>>0===0xf8a05800) { // PRFM PLDL1KEEP/PLDL3KEEP, [Xn, Wm, UXTW #3]
      // Model only the address, never an actual load or register write.
      const at=r[a]+(read(b)>>>0)*8-base
      if(at<0||at+8>m.ram.length)throw Error("prefetch outside image")
      if(profile)profile.prefetches=(profile.prefetches??0)+1
    } else if((w&0xffc0001f)>>>0===0xf9800000) { // PRFM PLDL1KEEP, [Xn,#imm]
      const at=r[a]+(w>>>10&4095)*8-base
      if(at<0||at+8>m.ram.length)throw Error("prefetch outside image")
      if(profile)profile.prefetches=(profile.prefetches??0)+1
    } else if((top&0x3f)===0x39 || (top&0x3f)===0x38) {
      const size=1<<(w>>>30),load=w&0x00400000
      let ptr=r[a], next
      if(top&1)ptr+=(w>>>10&4095)*size
      else if(w&0x00200000) {
        // UXTW takes the low word. LSL takes the whole X register.
        const index=(w&0x6000)===0x4000?read(b)>>>0:read(b)
        ptr+=index*((w&0x1000)?size:1)
      } else {
        const off=(w<<11)>>23,mode=w>>>10&3
        if(mode===1 || mode===3)next=ptr+off
        if(mode!==1)ptr+=off
      }
      // An indexed LDR may fetch an arbitrary 64-bit bitset. Keep the
      // exact bits through an immediate LSRV with a W-register consumer,
      // just as for the checked UMADDL pair above.
      if(load && size===8 && !(top&1) && w&0x00200000 && pc+8<=limit) {
        const use=view.getUint32(pc-base,true), narrow=view.getUint32(pc+4-base,true)
        const out=use&31, count=use>>>16&31
        // Split a two-word record before converting either half to a JS
        // number. The following MOV takes only the low word. An
        // in-place role payload also keeps the real high tag bits,
        // so an accidental use as a 64-bit pointer remains visible.
        const payload=dst>=6 && dst===(b&31)
        if((use&0xffffffe0)>>>0===0xd360fc00+dst*32 && out!==dst && dst!==31 &&
           (payload || (narrow&0xffffffe0)>>>0===0x2a0003e0+dst*65536)) {
          if(++steps>maxSteps)throw Error("instruction limit exceeded")
          if(profile&&ptr-base>=profile.stack)profile.stackLoad+=size
          const data=payload?load64(ptr-base):view.getUint32(ptr-base,true)
          if(!Number.isSafeInteger(data))throw Error("unrepresentable role payload")
          write(dst,data)
          write(out,view.getUint32(ptr+4-base,true))
          pc+=4
          continue
        }
        if((use&0xffe0fc00)>>>0===0x9ac02400 && (use>>>5&31)===dst && dst!==31 &&
           count!==dst && out!==31 && narrow>>>24===0x53 && (narrow>>>5&31)===out) {
          const bits=view.getBigUint64(ptr-base,true)
          const result=bits>>BigInt(read(count)&63)
          if(++steps>maxSteps)throw Error("instruction limit exceeded")
          if(profile&&ptr-base>=profile.stack)profile.stackLoad+=size
          write(dst,Number(bits&0xffffffffn))
          write(out,Number(result&0xffffffffn))
          pc+=4
          continue
        }
      }
      memory(load,dst,ptr,size)
      if(next!==undefined)r[a]=next
    } else if((w&0xffa00c00)>>>0===0xfc000000) { // LDUR / STUR Dd, [Xn, #simm9]
      vector(!!(w&0x00400000),dst,r[a]+((w<<11)>>23),8)
    } else if((top===0x3c || top===0xfc || top===0xbc) && (w&0x00200400)===0x400) {
      const wideVector=!!(w&0x00800000)
      if(wideVector!==(top===0x3c))throw Error("unexpected SIMD width")
      const offset=(w<<11)>>23
      vector(w&0x00400000,dst,r[a]+(w&0x800?offset:0),wideVector?16:top===0xfc?8:4)
      r[a]+=offset
    } else if((w&0xffa07c00)===0x4c802000) { // LD1/ST1 two or four consecutive Q registers
      const count=w&0x8000?2:4
      for(let j=0;j<count;j++)vector(w&0x00400000,(dst+j)&31,r[a]+j*16,16)
      r[a]+=b===31?count*16:r[b]
    } else if((w&0xffffffe0)===0x4f000400) { // MOVI Vd.4S, #0
      vectors.fill(0,dst*16,dst*16+16)
    } else if((w&0xffffffe0)===0x4f00e420) { // MOVI Vd.16B, #1
      vectors.fill(1,dst*16,dst*16+16)
    } else if((w&0xfffffc00)===0x4e010c00) { // DUP Vd.16B, Wn
      vectors.fill(read(a)&255,dst*16,dst*16+16)
    } else if((w&0xfffffc00)===0x4e020c00) { // DUP Vd.8H, Wn
      for(let j=0;j<16;j+=2)lanes.setUint16(dst*16+j,read(a),true)
    } else if((w&0xffe0fc00)===0x6e608400) { // SUB Vd.8H, Vn.8H, Vm.8H
      for(let j=0;j<16;j+=2) {
        const u=lanes.getUint16(a*16+j,true), v=lanes.getUint16(b*16+j,true)
        lanes.setUint16(dst*16+j,u-v,true)
      }
    } else if((w&0xffe0fc00)===0x6e208c00) { // CMEQ Vd.16B, Vn.16B, Vm.16B
      for(let j=0;j<16;j++)vectors[dst*16+j]=vectors[a*16+j]===vectors[b*16+j]?255:0
    } else if((w&0xffe08400)===0x6e000000) { // EXT Vd.16B, Vn.16B, Vm.16B, #n
      const start=(w>>>11)&15
      const combined=new Uint8Array(32)
      combined.set(vectors.subarray(a*16,a*16+16))
      combined.set(vectors.subarray(b*16,b*16+16),16)
      vectors.set(combined.subarray(start,start+16),dst*16)
    } else if((w&0xfffffc00)===0x0e013c00) { // UMOV Wd, Vn.B[0]
      write(dst,vectors[a*16])
    } else if((w&0xfffffc00)===0x6e30a800) { // UMAXV Bd,Vn.16B
      if(profile)profile.byteMaxima=(profile.byteMaxima??0)+1
      let maximum=0
      for(let j=0;j<16;j++)maximum=Math.max(maximum,vectors[a*16+j])
      vectors.fill(0,dst*16,dst*16+16)
      vectors[dst*16]=maximum
    } else if((w&0xbfe0fc00)===0x2e20c000) { // UMULL / UMULL2 Vd.8H, Vn, Vm
      const off=(w>>>30&1)*8
      const product=Array.from({length:8},(_,j)=>vectors[a*16+off+j]*vectors[b*16+off+j])
      for(let j=0;j<8;j++)lanes.setUint16(dst*16+2*j,product[j],true)
    } else if((w&0xffe0fc00)===0x4e60bc00) { // ADDP Vd.8H,Vn.8H,Vm.8H
      const pairs=Array.from({length:8},(_,j)=>{
        const p=(j<4?a:b)*16+(j&3)*4
        return lanes.getUint16(p,true)+lanes.getUint16(p+2,true)
      })
      for(let j=0;j<8;j++)lanes.setUint16(dst*16+2*j,pairs[j],true)
    } else if((w&0xffe3fc00)===0x0e023c00) { // UMOV Wd,Vn.H[index]
      write(dst,lanes.getUint16(a*16+2*(w>>>18&7),true))
    } else if((w&0xffe0fc00)===0x6e809400) { // UDOT Vd.4S, Vn.16B, Vm.16B
      for(let j=0;j<16;j+=4) {
        let sum=lanes.getUint32(dst*16+j,true)
        for(let k=j;k<j+4;k++)sum+=vectors[a*16+k]*vectors[b*16+k]
        lanes.setUint32(dst*16+j,sum,true)
      }
    } else if((w&0xfffffc00)===0x6e202800) { // UADDLP Vd.8H, Vn.16B
      for(let j=0;j<16;j+=2)
        lanes.setUint16(dst*16+j,vectors[a*16+j]+vectors[a*16+j+1],true)
    } else if((w&0xfffffc00)===0x6e602800) { // UADDLP Vd.4S, Vn.8H
      for(let j=0;j<16;j+=4)
        lanes.setUint32(dst*16+j,lanes.getUint16(a*16+j,true)+lanes.getUint16(a*16+j+2,true),true)
    } else if((w&0xfffffc00)===0x6e206800) { // UADALP Vd.8H, Vn.16B
      for(let j=0;j<16;j+=2) {
        const pair=vectors[a*16+j]+vectors[a*16+j+1]
        lanes.setUint16(dst*16+j,lanes.getUint16(dst*16+j,true)+pair,true)
      }
    } else if((w&0xfffffc00)===0x6e606800) { // UADALP Vd.4S, Vn.8H
      for(let j=0;j<16;j+=4) {
        const pair=lanes.getUint16(a*16+j,true)+lanes.getUint16(a*16+j+2,true)
        lanes.setUint32(dst*16+j,lanes.getUint32(dst*16+j,true)+pair,true)
      }
    } else if((w&0xffe0fc00)===0x4ec03800) { // ZIP1 Vd.2D, Vn.2D, Vm.2D
      const lo=lanes.getBigUint64(a*16,true),hi=lanes.getBigUint64(b*16,true)
      lanes.setBigUint64(dst*16,lo,true)
      lanes.setBigUint64(dst*16+8,hi,true)
    } else if((w&0xffe0bc00)===0x4e803800) { // ZIP1 / ZIP2 .4S
      const off=(w&0x4000)?8:0
      const src=[a*16,b*16,a*16+4,b*16+4].map(pos=>lanes.getUint32(pos+off,true))
      for(const [i,x] of src.entries())lanes.setUint32(dst*16+4*i,x,true)
    } else if((w&0xffe0bc00)===0x4e801800) { // UZP1 / UZP2 .4S
      const offset=w&0x4000?4:0
      const src=[a*16,a*16+8,b*16,b*16+8].map(pos=>lanes.getUint32(pos+offset,true))
      for(const [i,x] of src.entries())lanes.setUint32(dst*16+4*i,x,true)
    } else if((w&0xffe0fc00)===0x6ea08c00||(w&0xffe0fc00)===0x6ea03c00||
              (w&0xffe0fc00)===0x6ea03400) { // CMEQ / CMHS / CMHI .4S
      const op=w&0xffe0fc00
      for(let j=0;j<16;j+=4) {
        const x=lanes.getUint32(a*16+j,true),y=lanes.getUint32(b*16+j,true)
        const pass=op===0x6ea08c00?x===y:op===0x6ea03c00?x>=y:x>y
        lanes.setUint32(dst*16+j,pass?0xffffffff:0,true)
      }
    } else if((w&0xfffefc00)===0x6eb0a800) { // UMINV / UMAXV Sd, Vn.4S
      const min=!!(w&0x10000)
      let value=min?0xffffffff:0
      for(let j=0;j<16;j+=4)value=(min?Math.min:Math.max)(value,lanes.getUint32(a*16+j,true))
      vectors.fill(0,dst*16,dst*16+16)
      lanes.setUint32(dst*16,value,true)
    } else if((w&0xffe0fc00)===0x4e601c00) { // BIC .16B
      for(let j=0;j<16;j++)vectors[16*dst+j]=vectors[16*a+j]&~vectors[16*b+j]
    } else if((w&0xfffffc00)===0x4e080400) { // DUP Vd.2D, Vn.D[0]
      const x=lanes.getBigUint64(a*16,true)
      lanes.setBigUint64(dst*16,x,true)
      lanes.setBigUint64(dst*16+8,x,true)
    } else if((w&0xffbffc00)===0x6ea1f800) { // FSQRT .4S or .2D
      const size=(w&0x400000)?8:4
      for(let j=0;j<16;j+=size) {
        const x=size===8?lanes.getFloat64(a*16+j,true):lanes.getFloat32(a*16+j,true)
        floatLane(dst*16+j,size,Math.sqrt(x))
      }
    } else if((w&0xffbffc00)===0x6e30f800||(w&0xfffffc00)===0x7e70f800) {
      // FMAXV across four singles or FMAXP across two doubles.
      const size=(w&0x400000)?8:4
      let max=-Infinity
      for(let j=0;j<16;j+=size)max=Math.max(max,
        size===8?lanes.getFloat64(a*16+j,true):lanes.getFloat32(a*16+j,true))
      floatLane(dst*16,size,max)
      vectors.fill(0,dst*16+size,dst*16+16)
    } else if((w&0xff20fc00)===0x4e20f400) { // FMAX / FMIN, propagating NaNs
      const size=(w&0x400000)?8:4
      for(let j=0;j<16;j+=size) {
        const x=size===8?lanes.getFloat64(a*16+j,true):lanes.getFloat32(a*16+j,true)
        const y=size===8?lanes.getFloat64(b*16+j,true):lanes.getFloat32(b*16+j,true)
        floatLane(dst*16+j,size,(w&0x800000?Math.min:Math.max)(x,y))
      }
    } else if((w&0x9ffffc00)===0x0f20a400) { // SXTL / UXTL and high halves, .2S to .2D
      const from=a*16+(w>>>30&1)*8
      const words=[from,from+4].map(p=>w&0x20000000?lanes.getUint32(p,true):lanes.getInt32(p,true))
      for(let j=0;j<2;j++)lanes.setBigInt64(dst*16+j*8,BigInt(words[j]),true)
    } else if((w&0xdfc0fc00)===0x4f40e400) { // SCVTF / UCVTF .2D with fractional bits
      const scale=2**((w>>>16&63)-64)
      for(let j=0;j<16;j+=8){
        const p=a*16+j
        const raw=w&0x20000000?lanes.getBigUint64(p,true):lanes.getBigInt64(p,true)
        floatLane(dst*16+j,8,Number(raw)*scale)
      }
    } else if((w&0xdffffc00)===0x4ee0f800) { // FABS / FNEG .2D, preserve payloads
      for(let j=0;j<16;j+=8){
        const bits=lanes.getBigUint64(16*a+j,true)
        lanes.setBigUint64(dst*16+j,w&0x20000000?bits^(1n<<63n):bits&((1n<<63n)-1n),true)
      }
    } else if((w&0xdfbffc00)===0x4e21d800) { // SCVTF / UCVTF .4S or .2D
      const size=(w&0x400000)?8:4,unsigned=!!(w&0x20000000)
      for(let j=0;j<16;j+=size) {
        const p=a*16+j
        const x=size===8?Number(unsigned?lanes.getBigUint64(p,true):lanes.getBigInt64(p,true)):
          unsigned?lanes.getUint32(p,true):lanes.getInt32(p,true)
        floatLane(dst*16+j,size,x)
      }
    } else if((w&0xdfbffc00)===0x4ea1b800) { // FCVTZS / FCVTZU .4S or .2D
      const size=(w&0x400000)?8:4,unsigned=!!(w&0x20000000)
      const bound=1n<<BigInt(size*8-(unsigned?0:1)),min=unsigned?0n:-bound
      for(let j=0;j<16;j+=size) {
        const x=size===8?lanes.getFloat64(a*16+j,true):lanes.getFloat32(a*16+j,true)
        const z=Number.isNaN(x)?0n:x>=bound?bound-1n:x<=min?min:BigInt(Math.trunc(x))
        if(size===8)lanes.setBigInt64(dst*16+j,z,true)
        else lanes.setInt32(dst*16+j,Number(z),true)
      }
    } else if((w&0xffe0fc00)===0x4e20d400||(w&0xffe0fc00)===0x4ea0d400||
              (w&0xffe0fc00)===0x6e20dc00||(w&0xffe0fc00)===0x6e20fc00||
              (w&0xffe0fc00)===0x4e20e400||(w&0xffe0fc00)===0x6ea0e400) {
      const op=w&0xffe0fc00
      for(let j=0;j<16;j+=4) {
        const x=lanes.getFloat32(a*16+j,true),y=lanes.getFloat32(b*16+j,true)
        const z=op===0x4e20d400?x+y:op===0x4ea0d400?x-y:
          op===0x6e20dc00?x*y:op===0x6e20fc00?x/y:op===0x4e20e400?x===y:x>y
        if(typeof z==="boolean")lanes.setUint32(dst*16+j,z?0xffffffff:0,true)
        else floatLane(dst*16+j,4,z)
      }
    } else if((w&0xffe0fc00)===0x4e60d400||(w&0xffe0fc00)===0x4ee0d400||
              (w&0xffe0fc00)===0x6e60dc00||(w&0xffe0fc00)===0x6e60fc00||
              (w&0xffe0fc00)===0x4e60e400||(w&0xffe0fc00)===0x6e60e400||
              (w&0xffe0fc00)===0x6ee0e400) { // arithmetic and ordered comparisons .2D
      const op=w&0xffe0fc00
      for(let j=0;j<16;j+=8) {
        const x=lanes.getFloat64(a*16+j,true),y=lanes.getFloat64(b*16+j,true)
        const z=op===0x4e60d400?x+y:op===0x4ee0d400?x-y:
          op===0x6e60dc00?x*y:op===0x6e60fc00?x/y:
          op===0x4e60e400?x===y:op===0x6e60e400?x>=y:x>y
        if(typeof z==="boolean")lanes.setBigUint64(dst*16+j,z?0xffffffffffffffffn:0n,true)
        else floatLane(dst*16+j,8,z)
      }
    } else if((w&0xfffffc00)===0x0e612800 || (w&0xfffffc00)===0x0e212800) {
      // XTN from words or halfwords. Source and destination can alias.
      const width=w&0x00400000?2:1
      permute.set(vectors.subarray(a*16,a*16+16))
      vectors.fill(0,dst*16,dst*16+16)
      for(let j=0;j<8;j+=width)
        vectors.set(permute.subarray(j*2,j*2+width),dst*16+j)
    } else if((w&0xfffffc00)===0x5e180400) { // DUP Dd, Vn.D[1]
      const value=lanes.getBigUint64(a*16+8,true)
      lanes.setBigUint64(dst*16,value,true)
      lanes.setBigUint64(dst*16+8,0n,true)
    } else if((w&0xbffffc00)===0x2f08a400 || (w&0xbffffc00)===0x2f10a400) {
      // USHLL/USHLL2 widening one half of a byte or halfword vector.
      const from=a*16+((w>>>30&1)*8)
      const halfwords=(w&0x100000)!==0
      permute.set(vectors.subarray(from,from+8))
      for(let i=0;i<8;i+=halfwords?2:1) {
        if(halfwords)lanes.setUint32(dst*16+i*2,permute[i]|permute[i+1]<<8,true)
        else lanes.setUint16(dst*16+i*2,permute[i],true)
      }
    } else if((w&0xfffffc00)===0x4e040c00) { // DUP Vd.4S, Wn
      for(let j=0;j<16;j+=4)lanes.setUint32(dst*16+j,read(a),true)
    } else if((w&0xffe7fc00)===0x4e040400) { // DUP Vd.4S, Vn.S[index]
      const value=lanes.getUint32(16*a+4*((w>>>19)&3),true)
      for(let j=0;j<16;j+=4)lanes.setUint32(16*dst+j,value,true)
    } else if((w&0xffe0cc00)===0x6f200400 && (w&0x3000)) { // USRA, URSHR, URSRA .4S
      const shift=32-((w>>>16)&31), bias=(w&0x2000)?2**(shift-1):0
      for(let j=0;j<16;j+=4) {
        const old=(w&0x1000)?lanes.getUint32(dst*16+j,true):0
        const value=lanes.getUint32(a*16+j,true)+bias
        lanes.setUint32(dst*16+j,old+Math.floor(value/2**shift),true)
      }
    } else if((w&0xffe0fc00)===0x4f205400 || (w&0xffe0fc00)===0x6f200400) { // SHL / USHR Vd.4S
      const amount=(w>>>16)&31
      for(let j=0;j<16;j+=4) {
        const source=lanes.getUint32(a*16+j,true)
        const value=(w&0x20000000) ? (amount===0?0:source>>>(32-amount)) : source<<amount
        lanes.setUint32(dst*16+j,value,true)
      }
    } else if((w&0xffe0fc00)===0x4ea09400) { // MLA Vd.4S, Vn.4S, Vm.4S
      for(let j=0;j<16;j+=4) {
        const product=Math.imul(lanes.getUint32(a*16+j,true),lanes.getUint32(b*16+j,true))
        lanes.setUint32(dst*16+j,lanes.getUint32(dst*16+j,true)+product,true)
      }
    } else if((w&0xffe0fc00)===0x4ea08400 || (w&0xffe0fc00)===0x6ea08400 ||
              (w&0xffe0fc00)===0x4ea09c00 || (w&0xffe0fc00)===0x4e201c00 ||
              (w&0xffe0fc00)===0x4ea01c00 || (w&0xffe0fc00)===0x6e201c00) {
      const op=w&0xffe0fc00
      for(let j=0;j<16;j+=4) {
        const x=lanes.getUint32(a*16+j,true),y=lanes.getUint32(b*16+j,true)
        const z=op===0x4ea08400?x+y:op===0x6ea08400?x-y:op===0x4ea09c00?Math.imul(x,y):
          op===0x4e201c00?x&y:op===0x4ea01c00?x|y:x^y
        lanes.setUint32(dst*16+j,z,true)
      }
    } else if((w&0xbfe0fc00)===0x2ea08000) { // UMLAL / UMLAL2 Vd.2D,Vn,Vm
      const high=(w>>>30&1)*8
      const products=[0,4].map(off=>BigInt(lanes.getUint32(a*16+high+off,true))*
                                    BigInt(lanes.getUint32(b*16+high+off,true)))
      for(let j=0;j<2;j++) {
        const p=dst*16+j*8
        lanes.setBigUint64(p,lanes.getBigUint64(p,true)+products[j],true)
      }
    } else if((w&0xfffffc00)===0x6ea06800) { // UADALP Vd.2D, Vn.4S
      for(let j=0;j<16;j+=8) {
        const pair=lanes.getUint32(a*16+j,true)+lanes.getUint32(a*16+j+4,true)
        const off=dst*16+j
        lanes.setBigUint64(off,lanes.getBigUint64(off,true)+BigInt(pair),true)
      }
    } else if((w&0xffe0fc00)===0x4ea0bc00) { // ADDP .4S
      const src=[a*16,a*16+8,b*16,b*16+8].map(p=>lanes.getUint32(p,true)+lanes.getUint32(p+4,true))
      for(const [i,x] of src.entries())lanes.setUint32(dst*16+4*i,x,true)
    } else if((w&0xffe0fc00)===0x4e20bc00) { // ADDP Vd.16B, Vn.16B, Vm.16B
      // Read both sources before updating an overlapping destination.
      for(let i=0;i<16;i++){
        const j=(i<8?a:b)*16+2*(i&7)
        permute[i]=vectors[j]+vectors[j+1]
      }
      vectors.set(permute,16*dst)
    } else if((w&0xfffffc00)===0x5ef1b800) { // ADDP Dd, Vn.2D
      const pair=lanes.getBigUint64(a*16,true)+lanes.getBigUint64(a*16+8,true)
      lanes.setBigUint64(dst*16,pair,true)
      lanes.setBigUint64(dst*16+8,0n,true)
    } else if((w&0xfffffc00)===0x6eb03800) { // UADDLV Dd, Vn.4S
      let sum=0
      for(let j=0;j<16;j+=4)sum+=lanes.getUint32(a*16+j,true)
      vectors.fill(0,dst*16,dst*16+16)
      lanes.setBigUint64(dst*16,BigInt(sum),true)
    } else if((w&0xffbffc00)>>>0===0x9e380000) { // FCVTZS Xd, Sn/Dn
      const x=w&0x400000?lanes.getFloat64(a*16,true):lanes.getFloat32(a*16,true)
      const bound=1n<<63n
      writeX(dst,Number.isNaN(x)?0n:x>=2**63?bound-1n:x<=-(2**63)?-bound:BigInt(Math.trunc(x)))
    } else if((w&0xfffffc00)>>>0===0x9e660000) { // FMOV Xd, Dn
      writeX(dst,lanes.getBigUint64(a*16,true))
    } else if((w&0xfffffc00)===0x4e31b800) { // ADDV Bd, Vn.16B
      const sum=vectors.subarray(a*16,a*16+16).reduce((x,y)=>x+y,0)
      vectors.fill(0,dst*16,dst*16+16)
      vectors[dst*16]=sum
    } else if((w&0xfffffc00)===0x4eb1b800) { // ADDV Sd, Vn.4S
      let sum=0
      for(let j=0;j<16;j+=4)sum+=lanes.getUint32(a*16+j,true)
      vectors.fill(0,dst*16,dst*16+16)
      lanes.setUint32(dst*16,sum,true)
    } else if((w&0xfffffc00)===0x1e270000) { // FMOV Sd, Wn
      vectors.fill(0,dst*16,dst*16+16)
      lanes.setUint32(dst*16,read(a),true)
    } else if((w&0xffe7fc00)===0x4e041c00) { // INS Vd.S[index], Wn
      lanes.setUint32(dst*16+4*(w>>>19&3),read(a),true)
    } else if((w&0xffe7fc00)===0x0e043c00) { // UMOV Wd, Vn.S[index]
      write(dst,lanes.getUint32(a*16+4*(w>>>19&3),true))
    } else if((w&0xffbe8000)===0x1e028000) { // SCVTF / UCVTF Sd or Dd, Wn, #fbits
      const x=w&0x10000?read(a)>>>0:read(a)|0
      const value=x*2**((w>>>10&63)-64)
      vectors.fill(0,dst*16,dst*16+16)
      if(w&0x400000)lanes.setFloat64(dst*16,value,true)
      else lanes.setFloat32(dst*16,value,true)
    } else if(top===0x1e && (w&0x00a00000)===0x00200000) {
      const double=!!(w&0x400000), op=w&0xffa0fc00
      const value=i=>double?lanes.getFloat64(16*i,true):lanes.getFloat32(16*i,true)
      const x=value(a),y=value(b)
      if((w&0xfffffc00)===0x1e260000) {
        write(dst,lanes.getUint32(a*16,true))
        continue
      }
      if(op===0x1e20c000 && b===0 && double) { // FABS Dd, Dn
        const bits=lanes.getBigUint64(a*16,true)&0x7fffffffffffffffn
        lanes.setBigUint64(dst*16,bits,true)
        lanes.setBigUint64(dst*16+8,0n,true)
        continue
      }
      if(op===0x1e204000 && b===0 && double) { // FMOV Dd, Dn
        lanes.setBigUint64(dst*16,lanes.getBigUint64(a*16,true),true)
        lanes.setBigUint64(dst*16+8,0n,true)
        continue
      }
      const conditional=(w&0xffa00c10)===0x1e200400 // FCCMP Sn/Dn, Sm/Dm, #nzcv, cond
      if(conditional&&!condition(w>>>12&15)){
        negative=!!(w&8)
        zero=!!(w&4)
        carry=!!(w&2)
        overflow=!!(w&1)
        continue
      }
      if(conditional||op===0x1e202000 && dst===0) { // FCCMP or FCMP
        const unordered=Number.isNaN(x)||Number.isNaN(y)
        negative=x<y
        zero=x===y
        carry=unordered||x>=y
        overflow=unordered
        continue
      }
      let result
      if((w&0xffe01fe0)===0x1e601000) { // FMOV Dd, #imm8
        const imm=w>>>13&255
        result=(imm&128?-1:1)*(1+(imm&15)/16)*2**((imm>>>4&3)+(imm&64?-3:1))
      }
      else if(op===0x1e20c000&&b===1)result=Math.sqrt(x)
      else if(op===0x1e200800)result=x*y
      else if(op===0x1e201800)result=x/y
      else if(op===0x1e202800)result=x+y
      else if(op===0x1e203800)result=x-y
      else if(op===0x1e200000&&b===2)result=read(a)|0
      else if(op===0x1e200000&&b===3)result=read(a)>>>0
      else throw Error("unsupported scalar floating instruction "+w.toString(16))
      vectors.fill(0,dst*16,dst*16+16)
      if(double)lanes.setFloat64(dst*16,result,true)
      else lanes.setFloat32(dst*16,result,true)
    } else if((w&0xffe0fc00)>>>0===0xfc607800) { // LDR Dd,[Xn,Xm,LSL #3]
      vector(true,dst,r[a]+read(b)*8,8)
    } else if((w&0xffc00000)>>>0===0xfd400000) { // LDR Dd,[Xn,#imm]
      vector(true,dst,r[a]+((w>>>10)&4095)*8,8)
    } else if(top===0xac || top===0xad || top===0x6c || top===0x6d || top===0x2c || top===0x2d) {
      const size=top&128?16:top&64?8:4
      const off=((w<<10)>>25)*size, load=w&0x00400000
      const mode=w>>>23&3,addr=r[a]
      if(mode===0)throw Error("unexpected SIMD pair mode")
      const ptr=mode===1?addr:addr+off
      vector(load,dst,ptr,size)
      vector(load,c,ptr+size,size)
      if(mode!==2)r[a]=addr+off
    } else if(top===0xa8 || top===0xa9 || top===0x28 || top===0x29) {
      const width=top<0x80?4:8
      const off=((w<<10)>>25)*width, load=w&0x00400000
      const mode=w>>>23&3,addr=r[a]
      const ptr=mode===1?addr:addr+off
      memory(load,dst,ptr,width)
      memory(load,c,ptr+width,width)
      if(mode!==2)r[a]=addr+off
    } else if(top===0x9c) { // LDR Qt, PC-relative signed imm19
      vector(true,dst,origin+(((w<<8)>>13)*4),16)
    } else if(top===0x58) {
      memory(true,dst,origin+(((w<<8)>>13)*4),8)
    } else if(top===0xd6 && dst===0) {
      const op=w>>>21&3
      const target=r[a]
      if(op===1)r[30]=pc
      if(target>=start && target<limit)pc=target
      else {
        m.invoke(target)
        split&=~0x3ffff
        pc=r[30]
      }
    } else if(w===0xd4001001||w===0xd4000001) {
      carry=m.syscall(r[m.os==="macos"?16:8])
      split&=~1
    } else if((w&0xff800000)>>>0===0x3d800000) { // STR/LDR Qd, [Xn,#imm]
      vector(w&0x00400000,dst,r[a]+((w>>>10)&4095)*16,16)
    } else if((w&0xffe0fc00)===0x0cc07000) { // LD1 {Vd.8B}, [Xn], Xm
      vector(true,dst,r[a],8)
      r[a]+=b===31?8:read(b)
    } else if((w&0xbfe0ec00)===0x0dc08000 || (w&0xbfe0fc00)===0x0dc08400) { // LD1 {Vd.S/D}[lane], [Xn], Xm
      const size=w&1024?8:4,lane=((w>>>30&1)*8+(w>>>12&1)*4)
      const ptr=r[a]-base
      if(ptr<0||ptr+size>m.ram.length)throw Error("LD1 outside memory")
      if(profile&&ptr>=profile.stack)profile.stackLoad+=size
      vectors.set(m.ram.subarray(ptr,ptr+size),16*dst+lane)
      r[a]+=b===31?size:read(b)
    } else if((w&0xfffffc00)===0x4ddfc000) { // LD1R {Vd.16B}, [Xn], #1
      const ptr=r[a]++-base
      if(profile&&ptr>=profile.stack)profile.stackLoad++
      vectors.fill(view.getUint8(ptr),16*dst,16*dst+16)
    } else if((w&0xff20bc00)===0x4e002800) { // TRN1 / TRN2
      const width=1<<(w>>>22&3),second=(w>>>14&1)*width
      for(let j=0;j<16;j++){
        const src=j&width?b:a
        permute[j]=vectors[src*16+(j&~width)+second]
      }
      vectors.set(permute,16*dst)
    } else if((w&0xffe08c00)===0x4e000000) { // TBL/TBX, one to four consecutive Q registers
      const length=16*(1+(w>>>13&3))
      for(let j=0;j<16;j++){
        const index=vectors[16*b+j]
        permute[j]=index<length?vectors[(16*a+index)&511]:w&4096?vectors[16*dst+j]:0
      }
      vectors.set(permute,16*dst)
    } else if((w&0xffe0fc00)===0x6e203400 || (w&0xffe0fc00)===0x6e208400) { // CMHI, SUB .16B
      for(let j=0;j<16;j++){
        const x=vectors[16*a+j],y=vectors[16*b+j]
        vectors[16*dst+j]=w&0x8000?x-y:x>y?255:0
      }
    } else if((w&0xbfe0fc00)===0x2e201000) { // UADDW / UADDW2 Vd.8H,Vn.8H,Vm
      const offset=(w>>>30&1)*8
      for(let j=0;j<8;j++){
        const sum=lanes.getUint16(16*a+2*j,true)+vectors[16*b+offset+j]
        permute[2*j]=sum
        permute[2*j+1]=sum>>>8
      }
      vectors.set(permute,16*dst)
    } else if((w&0xfffffc00)===0x4c408800||(w&0xfffffc00)===0x4c9f8800) { // LD2/ST2 .4S
      const ptr=r[a]-base
      if(ptr<0||ptr+32>m.ram.length)throw Error("pair vector outside memory")
      if(!(w&0x400000))written(ptr,32)
      else if(profile&&ptr>=profile.stack)profile.stackLoad+=32
      for(let j=0;j<8;j++) {
        const offset=((dst+(j&1))&31)*16+(j>>>1)*4
        if(w&0x400000)lanes.setUint32(offset,view.getUint32(ptr+j*4,true),true)
        else view.setUint32(ptr+j*4,lanes.getUint32(offset,true),true)
      }
      if(w&0x800000)r[a]+=32
    } else if((w&0xbf9fc000)===0x0d9f0000 || (w&0xbf9fcc00)===0x0d9f8000) {
      // LD1..4 / ST1..4 on one B or S lane with immediate post-index.
      if(profile)profile.laneTransfers=(profile.laneTransfers||0)+1
      const length=1+(w>>>21&1)+2*(w>>>13&1),size=w&0x8000?4:1
      const lane=(w>>>30&1)*8+(w>>>10&7),ptr=r[a]-base,bytes=length*size
      if(ptr<0||ptr+bytes>m.ram.length)throw Error("SIMD lane outside memory")
      if(!(w&0x400000))written(ptr,bytes)
      else if(profile&&ptr>=profile.stack)profile.stackLoad+=bytes
      for(let i=0;i<length;i++) {
        const at=((dst+i)&31)*16+lane,p=ptr+i*size
        for(let j=0;j<size;j++){
          if(w&0x400000)vectors[at+j]=m.ram[p+j]
          else m.ram[p+j]=vectors[at+j]
        }
      }
      r[a]+=bytes
    } else if((w&0xff60f400)===0x6e206400) { // UMIN / UMAX .16B or .4S
      if(profile)profile.vectorMinMax=(profile.vectorMinMax||0)+1
      const size=w&0x800000?4:1,select=w&2048?Math.min:Math.max
      for(let i=0;i<16;i+=size) {
        if(size===1)vectors[16*dst+i]=select(vectors[16*a+i],vectors[16*b+i])
        else lanes.setUint32(16*dst+i,select(lanes.getUint32(16*a+i,true),lanes.getUint32(16*b+i,true)),true)
      }
    } else if((w&0xffbfb000)===0x4c9f0000) { // LD3/4 or ST3/4 with post-index
      const length=w&0x4000?3:4,size=1<<(w>>>10&3)
      if(profile&&!(w&0x400000)&&length===4)profile.interleavedStores=(profile.interleavedStores||0)+1
      const ptr=r[a]-base,bytes=length*16
      if(ptr<0||ptr+bytes>m.ram.length)throw Error("SIMD structure outside memory")
      if(!(w&0x400000))written(ptr,bytes)
      else if(profile&&ptr>=profile.stack)profile.stackLoad+=bytes
      for(let j=0;j<bytes;j+=size){
        const i=j/size,at=((dst+i%length)&31)*16+Math.floor(i/length)*size
        for(let k=0;k<size;k++){
          if(w&0x400000)vectors[at+k]=m.ram[ptr+j+k]
          else m.ram[ptr+j+k]=vectors[at+k]
        }
      }
      r[a]+=bytes
    } else if((w&0xffe0bc00)===0x4e003800) { // ZIP1 / ZIP2 .16B
      const offset=(w>>>14&1)*8
      for(let j=0;j<8;j++){
        permute[2*j]=vectors[a*16+offset+j]
        permute[2*j+1]=vectors[b*16+offset+j]
      }
      vectors.set(permute,16*dst)
    } else if((w&0xffe0bc00)===0x4e001800) { // UZP1 or UZP2 .16B
      const tmp=new Uint8Array(16),offset=(w>>>14)&1
      for(let j=0;j<16;j++)tmp[j]=vectors[(j<8?a:b)*16+2*(j&7)+offset]
      vectors.set(tmp,dst*16)
    } else if((w&0xfff8fc00)===0x4f08_5400 || (w&0xfff8fc00)===0x6f08_0400 ||
              (w&0xfff8fc00)===0x4f08_0400 || (w&0xfff8fc00)===0x6f08_5400 ||
              (w&0xfff8fc00)===0x6f08_4400) { // 8-bit lane shifts and inserts
      const op=w&0xfff8fc00,n=b&7
      for(let j=0;j<16;j++){
        const x=vectors[16*a+j],d=vectors[16*dst+j]
        vectors[16*dst+j]=op===0x4f085400?x<<n:op===0x6f080400?x>>>(8-n):
          op===0x4f080400?((x<<24)>>24)>>(8-n):op===0x6f085400?(x<<n)|(d&((1<<n)-1)):
          (x>>>(8-n))|(d&~((1<<n)-1))
      }
    } else if((w&0xfff8fc00)===0x4f00e400) { // MOVI Vd.16B, #imm8
      vectors.fill(((w>>>11)&224)|a,16*dst,16*dst+16)
    } else if((w&0xfffffc00)===0x4e1f0400) { // DUP Vd.16B, Vn.B[15]
      vectors.fill(vectors[a*16+15],dst*16,dst*16+16)
    } else if((w&0xfffffc00)===0x6ea04800) { // CLZ .4S
      for(let j=0;j<16;j+=4)
        lanes.setUint32(dst*16+j,Math.clz32(lanes.getUint32(a*16+j,true)),true)
    } else if((w&0xfffffc00)===0x6e605800) { // RBIT .16B
      for(let j=0;j<16;j++) {
        let x=vectors[a*16+j]
        x=((x&0x55)<<1)|((x>>>1)&0x55)
        x=((x&0x33)<<2)|((x>>>2)&0x33)
        vectors[dst*16+j]=(x<<4)|(x>>>4)
      }
    } else if((w&0xfffffc00)===0x6e200800) { // REV32 .16B
      for(let j=0;j<16;j+=4)
        lanes.setUint32(dst*16+j,lanes.getUint32(a*16+j,false),true)
    } else if((w&0xfffffc00)===0x6e205800 || (w&0xfffffc00)===0x4e205800) { // NOT or CNT
      for(let j=0;j<16;j++){
        let x=vectors[16*a+j]
        if(top===0x6e)x=~x
        else {x-=x>>>1&85;x=(x&51)+(x>>>2&51);x=(x+(x>>>4))&15}
        vectors[16*dst+j]=x
      }
    } else if((w&0xffe0fc00)===0x6ea01c00 || (w&0xffe0fc00)===0x6ee01c00 ||
              (w&0xffe0fc00)===0x4ee01c00 || (w&0xffe0fc00)===0x4e208400 ||
              (w&0xffe0fc00)===0x4e209c00 || (w&0xffe0fc00)===0x4e209400 ||
              (w&0xffe08000)>>>0===0xce000000) { // BIT, BIF, ORN, ADD/MUL/MLA .16B, EOR3
      const op=w&0xffe0fc00
      for(let j=0;j<16;j++){
        const x=vectors[16*a+j],y=vectors[16*b+j],d=vectors[16*dst+j]
        vectors[16*dst+j]=top===0xce?x^y^vectors[16*c+j]:op===0x4e208400?x+y:
          op===0x4e209c00?x*y:op===0x4e209400?d+x*y:
          op===0x4ee01c00?x|~y:op===0x6ea01c00?d^((d^x)&y):d^((d^x)&~y)
      }
    } else if((w&0xbfe0fc00)===0x0ee0e000) { // 64-bit polynomial multiply, PMULL / PMULL2
      const off=(w>>>30&1)*8
      let x=lanes.getBigUint64(16*a+off,true),y=lanes.getBigUint64(16*b+off,true),out=0n
      while(y){if(y&1n)out^=x;y>>=1n;x<<=1n}
      lanes.setBigUint64(dst*16,out,true)
      lanes.setBigUint64(dst*16+8,out>>64n,true)
    } else if((w&0xfffffc00)===0x6e703800) { // UADDLV Sd, Vn.8H
      let sum=0
      for(let j=0;j<16;j+=2)sum+=lanes.getUint16(a*16+j,true)
      vectors.fill(0,dst*16,dst*16+16)
      lanes.setUint32(dst*16,sum,true)
    } else if(w!==0xd503201f)throw Error("unsupported ARM64 instruction "+w.toString(16))
  }
  if(fpcr!==0)throw Error("unrestored FPCR")
  return steps
}
