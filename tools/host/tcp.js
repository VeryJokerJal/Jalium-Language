link("socket",I,I,I,I)
link("connect",I,I,P,I)
link("getsockopt",I,I,I,I,P,P)
link("shutdown",I,I,I)
link("bind",I,I,P,I)
link("listen",I,I,I)
link("fcntl",I,...Array(9).fill(I))
link("accept",I,I,P,P)
link("getsockname",I,I,P,P)
link("close",I,I)
link("poll",I,P,I,I)
for(const op of ["recv","send"])link(op,L,I,P,L,I)
const addr=alloc(16),len=alloc(4),chunk=alloc(8192),p=addr.mutableBytes,l=len.mutableBytes,q=chunk.mutableBytes
const fd=[],tags=new Uint32Array(129),bad=f=>{$.close(f);return -1},retry=()=>[4,35].includes(errno())?-2:-1
function keep(f){
 if(f<0)return retry()
 if($.fcntl(f,4,4,0,0,0,0,0,4)<0)return bad(f)
 let flags=+$.fcntl(f,3,0,0,0,0,0,0,0)
 if(flags<0||!(flags&4))return bad(f)
 for(let i=1;i<=128;i++)if(fd[i]==null&&tags[i]<0xffffff00){
  fd[i]=f
  return tags[i]=(tags[i]+256)|i
 }
 return bad(f)
}
env.tcp=(h,b,c,op)=>{
 flush()
 h>>>=0;b>>>=0;c>>>=0
 if(op===1||op===8){
  if(b>65535)return -1
  let f=+$.socket(2,1,0)
  if(f<0)return -1
  p[0]=16;p[1]=2;p[2]=b>>>8;p[3]=b&255
  for(let j=0;j<4;j++)p[4+j]=h>>>(24-8*j)&255
  if(op===8){
   let key=keep(f)
   if(key===-1)return -1
   if(!$.connect(f,p,16)||errno()===36)return key
   fd[key&255]=null
   return bad(f)
  }
  if($.bind(f,p,16)||$.listen(f,128))return bad(f)
  return keep(f)
 }
 let i=h&255,f=fd[i]
 if(f==null||(tags[i]>>>0)!==h)return -1
 if(op===10)return +$.shutdown(f,1)
 if(op===9){
  l[0]=4
  return $.getsockopt(f,65535,4103,p,l)||p[0]||p[1]||p[2]||p[3]?-1:0
 }
 if(op===2){
  l[0]=16
  return $.getsockname(f,p,l)?-1:(p[2]<<8|p[3])&65535
 }
 if(op===3)return keep(+$.accept(f,null,null))
 if(op===4){fd[i]=null;return +$.close(f)}
 if(op===5){
  if((b!==1&&b!==2)||c>2147483647)return -1
  for(let j=0;j<4;j++)p[j]=f>>>(8*j)&255
  p[4]=b===1?1:4;p[5]=0;p[6]=0;p[7]=0
  let n=+$.poll(p,1,c)
  return n<0?retry():n
 }
 if(b>c||op<6||op>7)return -1
 if(b===c)return 0
 let m=new Uint8Array(app.exports.memory.buffer),k=Math.min(8192,c-b)
 if(c>m.length)return -1
 const block=op===7?pack(m.subarray(b,b+k),chunk,q):chunk
 let n=op===6?+$.recv(f,q,k,128):+$.send(f,block===chunk?q:block.bytes,k,524416)
 if(n<0)return retry()
 if(op===6)m.set(pull(chunk,q,n),b)
 return n
}
