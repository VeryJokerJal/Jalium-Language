// Run an already-built Wasm image using only the local Node host.
import fs from "node:fs"
import {createConsole} from "./console.mjs"
const module=new WebAssembly.Module(fs.readFileSync(process.argv[2]))
const {env,flush}=createConsole({
  readInto:b=>fs.readSync(0,b,0,b.length,null),
  writeFrom:b=>fs.writeSync(1,b)
})
try{
  if(WebAssembly.Module.imports(module).some(i=>i.name==="tcp")){
    const {runTcp}=await import("./tcp.mjs")
    const {nodeListener,nodeConnector}=await import("./node-tcp.mjs")
    process.exitCode=(await runTcp(module,env,{listen:nodeListener,connect:nodeConnector}))&255
  }else process.exitCode=new WebAssembly.Instance(module,{env}).exports.main()&255
}finally{flush()}
