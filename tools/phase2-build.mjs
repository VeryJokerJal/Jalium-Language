// Run the regular build driver and resolve its joined line numbers only on failure.
import {spawnSync} from "node:child_process"
import {readFileSync,readdirSync,statSync} from "node:fs"
import {join,dirname,resolve} from "node:path"
import {fileURLToPath} from "node:url"
import {projectPaths} from "../web/compiler.mjs"
const root=fileURLToPath(new URL("../",import.meta.url))
const args=process.argv.slice(2)
const ui=args[0]==="--ui"
if(ui)args.shift()
const [input,...flags]=args
if(!input)throw Error("phase2-build.mjs [--ui] PROJECT --target TARGET [--release] -o NEW_OUTPUT")
const win=process.platform==="win32"
const [driver,...params]=win
  ? ["powershell.exe","-NoProfile","-File",join(root,"jal.ps1"),"build",input,...(ui?["-UI"]:[]),
     ...flags.map(x=>x==="--target"?"-Target":x==="--release"?"-Release":x)]
  : [join(root,"jal"),...(ui?["ui"]:[]),"build",input,...flags]
const result=spawnSync(driver,params,{stdio:["inherit","inherit","pipe"]})
if(result.error)throw result.error
if(result.stderr.length)process.stderr.write(result.stderr)
process.exitCode=result.status??1
if(process.exitCode){
  const match=/Jalium line (\d+):/.exec(result.stderr.toString())
  console.error(input,flags.includes("--release")?"release":"debug",ui?"Std.UI":"Std")
  if(match){
    let line=Number(match[1])
    const paths=statSync(input).isDirectory()
      ? readdirSync(input).filter(p=>p.endsWith(".jal")&&!p.startsWith("."))
          .sort((a,b)=>Buffer.compare(Buffer.from(a),Buffer.from(b))).map(p=>join(input,p))
      : input.endsWith(".jalproj")?projectPaths(readFileSync(input)).map(p=>resolve(dirname(input),p)):[input]
    for(const path of paths){
      const lines=readFileSync(path,"utf8").split("\n")
      if(line>lines.length){line-=lines.length;continue}
      console.error(path+":"+line+"  "+JSON.stringify(lines[line-1].slice(0,240)))
      break
    }
  }
}
