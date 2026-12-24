// One dedicated worker per job, including compilation. Never interpolate
// project contents into executable code or mirror host objects into Wasm.
"use strict"
const workerURL=URL.createObjectURL(new Blob([document.getElementById("engine").textContent],{type:"text/javascript"}))
function previewSession(send) {
  let active=null
  function finish(result) {
    if (!active) return
    const {worker,alarm,id}=active
    clearTimeout(alarm)
    worker.terminate()
    active=null
    send({...result,id})
  }
  function deadline(ms) {
    clearTimeout(active.alarm)
    active.alarm=setTimeout(()=>finish({type:"error",message:"已超过 "+ms/1000+" 秒，任务已停止"}),ms)
  }
  function stop() { finish({type:"stopped"}) }
  function start(command) {
    stop()
    const worker=new Worker(workerURL)
    active={worker,id:command.id}
    deadline(30000)
    worker.onmessage=({data})=>{
      if (worker!==active?.worker) return
      if (data.type==="running") {
        deadline(10000)
        send({...data,id:active.id})
      } else finish(data)
    }
    worker.onerror=e=>{
      if (worker===active?.worker) finish({type:"error",message:e.message||"编译线程不可用"})
    }
    worker.postMessage(command)
  }
  return {start,stop}
}

function encodeBytes(bytes) {
  let s=""
  for (let i=0;i<bytes.length;i+=8192) s+=String.fromCharCode(...bytes.subarray(i,i+8192))
  return btoa(s)
}
