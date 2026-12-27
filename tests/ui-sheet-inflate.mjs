import {codec} from "./ui-sheet-codec.mjs"
import assert from "node:assert/strict"
import {deflateRawSync as compress,constants} from "node:zlib"
const inflate=await codec("use Std.UI.SheetInflate as Z;",`
use Std.System;
convert(mode,n)? noalloc = {
    mode==0=>Z.inflate(edit output,edit scratch,source[0..n])?;
    do Z.begin(edit scratch)?;
    done [previous=0] = {
        ready=Z.step(edit output,edit scratch,source[0..n],mode)?;
        size=scratch[Z.produced];
        size<previous or size-previous>mode=>fail System.invalid;
        ready=>size;
        next size;
    };
    done;
}
`)
let seed=135190,n=0
for(const data of [Buffer.alloc(0),Buffer.from("中英文单元格 & < > ".repeat(1500)),Buffer.alloc(65500,114),
  ...Array.from({length:32},(_,i)=>Buffer.from(Array.from({length:5+i*i*8},()=>((seed=Math.imul(48271,seed)>>>0)>>>5)%(4+7*i))))]){
  for(const options of [{level:0},{strategy:constants.Z_FIXED},{level:9}]){
    const input=compress(data,options)
    assert.deepEqual(inflate(input),data)
    for(const budget of [1,39,4096])assert.deepEqual(inflate(input,budget),data)
    for(const budget of [0,35])assert.throws(()=>inflate(input.subarray(0,-1),budget),/codec rejected/)
    n++
  }
}
for(const invalid of [[7],[3],[1,1,0,0,0,0]])assert.throws(()=>inflate(invalid),/codec rejected/)
assert.throws(()=>inflate(compress(Buffer.alloc(65537))),/codec rejected/)
console.log("ok ",n,"stored/fixed/dynamic Deflate streams, truncated and oversized records rejected")
