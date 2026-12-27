// Only called from a trusted file button or spreadsheet clipboard event.
// The scene supplies neither a path nor a MIME type. It answers a sequence
// of addressed, bounded requests. Ignore interrupted or stale responses.
export function createTransfers(exchange,finish){
  const ext=["sheet","csv","tsv","json","xlsx","clipboard","cut"]
  const mime=["","text/csv","text/tab-separated-values","application/json",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]
  const size=4096,cap=16*1024*1024
  let running=false
  function read(id,type,source,offset=0,final=true){
    if(source.length>cap-offset)return 75
    for(let at=0;at<source.length||!at;at+=size){
      const last=final&&at+size>=source.length
      const block=exchange(20,0x80000000|type<<16|id|(last?0x40000000:0),offset+at,source.subarray(at,at+size))
      if(!block)return 75
    }
    return 0
  }
  function part(id,type,offset){
    const block=exchange(21,0x80000000|type<<16|id,offset)
    return block&&(block.last||block.bytes.length===size)&&offset+block.bytes.length<=cap?block:null
  }
  function copy(id,type){
    const data=[]
    let n=0
    for(;;){
      const block=part(id,type,n)
      if(!block)return
      data.push(block.bytes)
      n+=block.bytes.length
      if(block.last)break
    }
    const bytes=new Uint8Array(n)
    let p=0
    for(const a of data){bytes.set(a,p);p+=a.length}
    return new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(bytes)
  }
  function paste(id,text){
    return text.includes("\0")?65:read(id,5,new TextEncoder().encode(text))
  }
  function clipboard(event){
    const node=event.target.closest?.("button[data-sheet]:enabled")
    if(!event.isTrusted||!node||!event.clipboardData||event.defaultPrevented||running)return
    event.preventDefault()
    const id=Number(node.dataset.sheet)
    running=true
    try{
      if(event.type==="paste"){
        if(!event.clipboardData.types.includes("text/plain"))return finish(id,65)
        const status=paste(id,event.clipboardData.getData("text/plain"))
        if(status)finish(id,status)
      }else{
        const text=copy(id,event.type==="cut"?6:5)
        if(text==null)return finish(id,75)
        event.clipboardData.setData("text/plain",text)
        finish(id,0)
      }
    }catch{finish(id,2)}finally{running=false}
  }
  async function open(id,type){
    const input=document.createElement("input")
    input.type="file"
    input.accept=type?"."+ext[type]:".csv,.tsv,.json,.xlsx"
    const file=await new Promise(resolve=>{
      input.onchange=()=>resolve(input.files[0])
      input.oncancel=()=>resolve(null)
      input.click()
    })
    if(!file)return 1
    if(file.size>cap)return 75
    const actual=ext.indexOf(file.name.slice(file.name.lastIndexOf(".")+1).toLowerCase())
    if(actual<1||actual>4||type&&actual!==type)return 65
    for(let at=0;at<file.size||!at;at+=size*8){
      const end=Math.min(file.size,at+size*8)
      const bytes=new Uint8Array(await file.slice(at,end).arrayBuffer())
      if(bytes.length!==end-at)return 2
      const status=read(id,actual,bytes,at,end===file.size)
      if(status)return status
    }
    // Successful reads terminate with a final Window.opened event.
  }
  async function save(id,type){
    const suffix="."+ext[type],name="Jalium"+suffix
    const handle=window.showSaveFilePicker&&await window.showSaveFilePicker({
      suggestedName:name,types:[{description:ext[type].toUpperCase(),accept:{[mime[type]]:[suffix]}}]})
    const data=[]
    let n=0
    for(;;){
      const block=part(id,type,n)
      if(!block)return 75
      data.push(block.bytes)
      n+=block.bytes.length
      if(block.last)break
      if(data.length%8===0)await new Promise(resolve=>setTimeout(resolve,0))
    }
    const blob=new Blob(data,{type:mime[type]})
    if(handle){
      const stream=await handle.createWritable()
      try{await stream.write(blob);await stream.close()}
      catch(error){await stream.abort().catch(()=>{});throw error}
      return 0
    }
    const link=document.createElement("a")
    link.href=URL.createObjectURL(blob)
    link.download=name;link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),30000)
    return 3
  }
  async function action({id,role,value}){
    const type=ext.indexOf(value)
    if(running||type<0||!type&&role===15||role===14&&type===6)return
    running=true
    try{
      if(type>=5){
        if(role===14){
          const status=paste(id,await navigator.clipboard.readText())
          if(status)finish(id,status)
        }else{
          const text=copy(id,type)
          if(text==null)return finish(id,75)
          await navigator.clipboard.writeText(text)
          finish(id,0)
        }
      }else{
        const status=await (role===14?open(id,type):save(id,type))
        if(status!=null)finish(id,status)
      }
    }catch(error){finish(id,error.name==="AbortError"?1:2)}
    finally{running=false}
  }
  return {action,clipboard}
}
