// Standalone JavaScriptCore host. Each marker separates an optional
// script fragment. Keep the Wasm payload independent of the IO bridge.
const decodeBlock=d=>Uint8Array.fromBase64(ObjC.unwrap(d.base64EncodedStringWithOptions(0))),raw=data.bytes
const code=Uint8Array.fromBase64?decodeBlock(data):Uint8Array.from({length:+data.length},(_,i)=>raw[i])
const I="int",P="void *",L="long",link=(n,r,...a)=>ObjC.bindFunction(n,[r,a])
link("exit","void",I)
let env={},app,flush=()=>{}
// -- IO
link("__error","int *")
const alloc=n=>$.NSMutableData.dataWithLength(n),errno=()=>$.__error()[0],stop=()=>$.exit(73)
const latin=$.NSISOLatin1StringEncoding
// Native reads can end anywhere. Only expose the bytes actually read.
// Older JavaScriptCore releases use the original byte accessor.
function pull(d,p,n){
 if(n>16&&Uint8Array.fromBase64)return decodeBlock(n===+d.length?d:d.subdataWithRange($.NSMakeRange(0,n)))
 return Uint8Array.from({length:n},(_,j)=>p[j]&255)
}
// ISO Latin-1 maps each 0..255 code unit to exactly one octet. Slice
// large file transfers to bound the JS call frame. A convenience data
// object avoids the retained allocation of alloc.init... per write.
function pack(v,d,p){
 const n=v.length
 if(n>16){
  let s=""
  for(let j=0;j<n;j+=8192)s+=String.fromCharCode.apply(null,v.subarray(j,j+8192))
  const b=$(s).dataUsingEncoding(latin)
  if(+b.length===n)return b
 }
 for(let j=0;j<n;j++)p[j]=v[j]
 return d
}
// -- Input
link("read",L,I,P,L)
const input=alloc(8192),src=input.mutableBytes
let i=0,z=0,buf
env.read=()=>{
 if(i===z){
  flush()
  do{z=+$.read(0,src,8192)}while(z<0&&errno()===4)
  if(z<0)stop()
  i=0
  if(!z)return 256
  buf=pull(input,src,z)
 }
 return buf[i++]
}
// -- Output
link("write",L,I,P,L)
const output=alloc(8192),out=output.mutableBytes,dst=new Uint8Array(8192)
let used=0
flush=()=>{
 while(used){
  const block=pack(dst.subarray(0,used),output,out)
  let n=+$.write(1,block===output?out:block.bytes,used)
  if(n<0&&errno()===4)continue
  if(n<=0)stop()
  used-=n
  if(used)dst.copyWithin(0,n,n+used)
 }
}
env.write=x=>{dst[used++]=x&255;if(used===8192||(x&255)===10)flush()}
