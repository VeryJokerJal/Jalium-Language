// Offline specialisation only. Emit ordinary Jalium declarations so the
// package works with the native, seed and Wasm front ends alike.
function order(t, T) {
  return `
    min${T}(a:${t},b:${t}) noalloc = { a<b => a; b; }
    max${T}(a:${t},b:${t}) noalloc = { a>b => a; b; }
    clamp${T}(x:${t},lo:${t},hi:${t})? noalloc = {
        lo>hi => fail 65;
        max${T}(lo,min${T}(x,hi));
    }
    pow${T}(base:${t},exponent:u32)? noalloc [x=base,n=exponent,y=${t}.cast(1)] = {
        n==0 => y;
        product = { (n&1)==0 => y; y*x; };
        n==1 => product;
        next x*x,n/2,product;
    }
`
}
function integerMath(t,T,width,signed) {
  return order(t,T)+`
    sqrt${T}(x:${t})? noalloc [lo=${t}(0),hi=${t}(${2n**BigInt(width/2)})] = {
        ${signed ? `x<${t}(0) => fail 65;` : ""}
        hi-lo==${t}(1) => lo;
        mid = lo+(hi-lo)/${t}(2);
        mid>x/mid => next lo,mid;
        next mid,hi;
    }
`
}
function integerConvert(t,T,width,signed) {
  const read = signed ? "_signed" : "_unsigned"
  const value = signed ? "Memory._abs128(i128.cast(x))" : "u128.cast(x)"
  const neg = signed ? `Memory._flag(x<${t}(0))` : "0"
  return `
    bigIntTo${T}(x:Memory.BigInt)? noalloc = ${t}.cast(Memory.${read}(x.key)?);
    decimalTo${T}(x:Memory.Decimal)? noalloc = ${t}.cast(Memory.${read}(x.key)?);
` + (t==="u32" ? "" : `
    ${t}ToBigInt(x:${t})? = Memory.BigInt(Memory._from128(${value},${neg})?);
    ${t}ToDecimal(x:${t})? = Memory.Decimal(Memory._from128(${value},${neg})?);
    parse${T}(src:[u8])? = {
        key = Memory._parse(src,false,0,false)?;
        defer Memory._del(key);
        ${t}.cast(Memory.${read}(key)?);
    }
    format${T}Into(edit dst:[u8],x:${t})? noalloc = Memory._print128(edit dst,${value},${neg})?;
`) + `
    format${T}(x:${t})? = {
        key = Memory._from128(${value},${neg})?;
        defer Memory._del(key);
        Memory._format(key)?;
    }
`
}
export function fixedNumbers(name) {
  let source = ""
  for (const width of [8,16,32,64,128]) for (const signed of [false,true]) {
    const t = (signed?"i":"u")+width, T=t.toUpperCase()
    if (name==="Math" && t!=="u32") source += integerMath(t,T,width,signed)
    if (name==="Convert") source += integerConvert(t,T,width,signed)
  }
  for (const width of [16,32,64]) {
    const t="f"+width, T=t.toUpperCase()
    if (name==="Memory") source += floatKernel(t,T,width)
    if (name==="Convert") source += floatConvert(t,T,width)
    if (name==="Math") source += floatMath(t,T,width)
  }
  return source
}

const floatBits = (x,width) => `bits(${x}),${width===64?`bits(${x},1)`:"0"},${{16:10,32:23,64:52}[width]},${{16:15,32:127,64:1023}[width]}`

function floatKernel(t,T,width) {
  const frac = {16:10,32:23,64:52}[width], bias = {16:15,32:127,64:1023}[width]
  return `
    _to${T}(key,neg)? = {
        parts = _parts(key,${frac},${bias})?;
        coefficient = u64.cast(parts.high)*u64(4294967296)+u64.cast(parts.low);
        value [v=${t}.cast(coefficient),e=parts.exponent] = {
            e>${bias+frac} => next v*${t}.cast(2),e-1;
            e<${bias+frac} => next v/${t}.cast(2),e+1;
            v;
        };
        neg!=0 => -value;
        value;
    }
`
}
function floatConvert(t,T,width) {
  const args = floatBits("x",width)
  return `
    ${t}ToDecimal(x:${t})? = Memory.Decimal(Memory._binaryDecimal(${args})?);
    decimalTo${T}(x:Memory.Decimal)? = Memory._to${T}(x.key,Memory._sign(Memory._digits(x.key)))?;
    bigIntTo${T}(x:Memory.BigInt)? = Memory._to${T}(x.key,Memory._sign(Memory._digits(x.key)))?;
    ${t}ToBigInt(x:${t})? = {
        p = Memory._binaryDigits(${args})?;
        Memory._scale(p)!=0 => fail 76;
        Memory.BigInt(Memory._rounded(p,Memory._len(p),Memory._sign(p),0,0,0,false)?);
    }
    parse${T}(src:[u8])? = {
        key = Memory._parse(src,true,0,false)?;
        defer Memory._del(key);
        Memory._to${T}(key,Memory._flag(src[0]=='-'))?;
    }
    format${T}Into(edit dst:[u8],x:${t})? noalloc = {
        p = Memory._binaryDigits(${args})?;
        Memory._emitInto(edit dst,p)?;
    }
    format${T}(x:${t})? = {
        p = Memory._binaryDigits(${args})?;
        Memory._formatDigits(p)?;
    }
`
}
function floatMath(t,T,width) {
  if (width!==16) return order(t,T)+`
    sqrt${T}(x:${t})? noalloc = {
        x<${t}.cast(0) or ${width===64?"(bits(x,1)&0x7ff00000)==0x7ff00000":"(bits(x)&0x7f800000)==0x7f800000"} => fail 65;
        ${t}.sqrt(x);
    }
`
  return order(t,T)+`
    sqrt${T}(x:${t})? = {
        x==${t}.cast(0) => x;
        key = Memory._binaryDecimal(${floatBits("x",width)})?;
        defer Memory._del(key);
        root = Memory._root(key,40,false)?;
        defer Memory._del(root);
        Memory._to${T}(root,0)?;
    }
`
}
