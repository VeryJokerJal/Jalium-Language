// Test an offline installation away from the checkout. The temporary
// directory owns only test inputs, tool copies and requested final outputs.
import {strict as assert} from "node:assert"
import {spawnSync} from "node:child_process"
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs"
import {join} from "node:path"
import {tmpdir} from "node:os"
import {fileURLToPath} from "node:url"

const root = fileURLToPath(new URL("../",import.meta.url))
const tmp = mkdtempSync(join(tmpdir(),"Jalium Std "))
const install = join(tmp,"tool chain")
const inputs = join(tmp,"program")
const win = process.platform === "win32"
const suffix = win ? ".exe" : ""
const packagePath = join(install,"stdlib/Std.jalpkg")
const pkg = readFileSync(join(root,"stdlib/Std.jalpkg"))
const selected = spawnSync(process.execPath,
  [join(root,"tools/pack-stdlib.mjs"),"--select","Std.IO.Path"])
assert.equal(selected.status,0,selected.stderr.toString())
assert(selected.stdout.length < pkg.length)
assert(!selected.stdout.includes("module IO.Console "))
assert.deepEqual(readFileSync(join(root,"stdlib/Std.jalpkg")),pkg)
function copy(file) { copyFileSync(join(root,file),join(install,file)) }

function cli(args,success = true) {
  const result = win
    ? spawnSync("powershell.exe",["-NoProfile","-File",join(install,"jal.ps1"),...args],{cwd:tmp})
    : spawnSync(join(install,"jal"),args,{cwd:tmp})
  if (result.error) throw result.error
  assert.equal(result.status === 0,success,result.stderr.toString())
  return result
}

try {
  for (const path of ["bin","bootstrap","stdlib"]) mkdirSync(join(install,path),{recursive:true})
  mkdirSync(inputs)
  copy("jal")
  copy("jal.ps1")
  copy("bootstrap/io.ps1")
  copy("bin/jalc.j0")
  copy("bin/j0"+suffix)
  const main = join(inputs,"a.jal")
  const use = join(inputs,"z.jal")
  const manifest = join(tmp,"app.jalproj")
  writeFileSync(main,"main=Math.max(3,42); // no newline")
  writeFileSync(use,"use Std.Math;")
  writeFileSync(manifest,"program/z.jal\r\nprogram/a.jal")
  const standalone = join(tmp,"standalone.jal")
  writeFileSync(standalone,"main=42;")
  const out = join(tmp,"answer"+suffix)
  for (const compiler of ["seed","self"]) {
    if (compiler === "self") copy("bin/jalc"+suffix)
    if (!win && compiler==="self") {
      const separator=join(install,"bootstrap/line-feed")
      copy("bootstrap/line-feed")
      assert.deepEqual(readFileSync(separator),Buffer.of(10))
      const modules=join(tmp,"more files")
      mkdirSync(modules)
      const alpha=join(modules,"-a start.jal")
      const beta=join(modules,"b.jal")
      const gamma=join(modules,"中文.jal")
      const wasm=join(tmp,"answer.wasm")
      writeFileSync(alpha,"answer=42;// no newline")
      writeFileSync(beta,"")
      writeFileSync(gamma,"main=answer;")
      const image=()=>{
        cli(["build",modules,"--target","wasm32","-o",wasm])
        const bytes=readFileSync(wasm)
        assert.equal(new WebAssembly.Instance(new WebAssembly.Module(bytes),
          {env:{read:()=>256,write:()=>assert.fail()}}).exports.main(),42)
        assert.match(cli(["build",modules,"-o",wasm],false).stderr.toString(),/already exists/)
        assert.deepEqual(readFileSync(wasm),bytes)
        rmSync(wasm)
        return bytes
      }
      const reference=image()
      // Exercise the direct pipeline with each magic byte, including
      // a leading NUL, and a destination that starts with '-'.
      const source = readFileSync(standalone)
      for (const [tag, target] of Object.entries({m:"macos-arm64",d:"macos-x64",
        l:"linux-x64",a:"linux-arm64",w:"windows-x64",v:"windows-arm64",
        b:"wasm32",j:"macos-system"})) {
        const name="-target-"+tag
        const expected=spawnSync(join(install,"bin/jalc"),[],
          {input:Buffer.concat([Buffer.from("R"+tag),source])})
        assert.equal(expected.status,0)
        cli(["build",standalone,"--target",target,"--release","-o",name])
        assert.deepEqual(readFileSync(join(tmp,name)),expected.stdout)
        rmSync(join(tmp,name))
      }
      const bad=join(tmp,"bad.jalproj")
      writeFileSync(bad,"program/../standalone.jal")
      assert.match(cli(["build",bad,"-o",wasm],false).stderr.toString(),/Invalid project entry/)
      assert(!existsSync(wasm))
      // A copied minimal toolchain may not include the optional LF file.
      rmSync(separator)
      assert.deepEqual(image(),reference)
      writeFileSync(separator,"\nextra")
      assert.deepEqual(image(),reference)
      copy("bootstrap/line-feed")
      writeFileSync(gamma,"main=answer;\x00")
      assert.match(cli(["build",modules,"-o",wasm],false).stderr.toString(),/invalid source byte/)
      assert(!existsSync(wasm))
      // A blank middle file must contribute its own line boundary.
      writeFileSync(gamma,"main=unknownName;")
      assert.match(cli(["build",modules,"-o",wasm],false).stderr.toString(),/line 3:/)
      assert(!existsSync(wasm))
    }
    cli(["check",standalone])
    assert.match(cli(["check",inputs],false).stderr.toString(),/missing Std package/)
    const filename = join(tmp,"path.jal")
    writeFileSync(filename,'use Std.IO.Path;main=Path.fileNameStart("a/b")?;')
    assert.match(cli(["check",filename],false).stderr.toString(),/missing Std package/)
    writeFileSync(filename,'use Std;main=Path.fileNameStart("a/b")?;')
    assert.match(cli(["check",filename],false).stderr.toString(),/missing Std package/)
    writeFileSync(packagePath,selected.stdout)
    for (const directive of ["use Std;", "use Std.*;", "use Std.IO;", "use Std.IO.*;", "use Std.IO.Path;"]) {
      writeFileSync(filename,directive+'main=Path.fileNameStart("a/b")?;')
      cli(["check",filename])
    }
    writeFileSync(filename,'use Std;main=Console.writeLine("hi");')
    assert.match(cli(["check",filename],false).stderr.toString(),/unknown name|type mismatch/)
    assert.match(cli(["check",inputs],false).stderr.toString(),/library/)
    writeFileSync(packagePath,pkg.subarray(0,-2))
    assert.match(cli(["build",inputs,"-o",out],false).stderr.toString(),/damaged Std package/)
    assert(!existsSync(out))
    // A same-length modification must be caught before any output file exists.
    const damaged = Buffer.from(pkg)
    damaged[damaged.length-2] ^= 1
    writeFileSync(packagePath,damaged)
    assert.match(cli(["build",inputs,"-o",out],false).stderr.toString(),/damaged Std package/)
    assert(!existsSync(out))
    const wrong = Buffer.from(pkg)
    wrong[3] = 51
    writeFileSync(packagePath,wrong)
    assert.match(cli(["check",manifest],false).stderr.toString(),/incompatible Std package/)
    writeFileSync(packagePath,pkg)
    const symbolic = join(tmp,"equation.jal")
    writeFileSync(symbolic,"main={?x + 4 = 2; print x; each ?t^2=4{print t;} 0;}")
    cli(["build",symbolic,"-o",out,win?"-Release":"--release"])
    const roots = spawnSync(out,[],{cwd:tmp})
    assert.equal(roots.status,0)
    assert.equal(roots.stdout.toString(),"-2\n-2\n2\n")
    rmSync(out)
    const numeric = join(tmp,"literal.jal")
    writeFileSync(numeric,"main={x=170141183460469231731687303715884105728;y=x+1;y>x=>42;0;}")
    cli(["check",numeric])
    writeFileSync(numeric,"main={x=Decimal(0.1)+Decimal(0.2);x==Decimal(0.3)=>42;0;}")
    cli(["build",numeric,"-o",out,win?"-Release":"--release"])
    assert.equal(spawnSync(out,[],{cwd:tmp}).status,42)
    rmSync(out)
    cli(["check",inputs])
    cli(["build",manifest,"-o",out,win?"-Release":"--release"])
    const echo = join(tmp,"echo"+suffix)
    const script = join(tmp,"echo.jal")
    copyFileSync(join(root,"examples/standard/compat/console.jal"),script)
    cli(["build",script,"-o",echo,win?"-Release":"--release"])
    const orders = join(tmp,"orders"+suffix)
    cli(["build",join(root,"examples/orders/standard.jalproj"),"-o",orders,win?"-Release":"--release"])
    rmSync(packagePath)
    const sale = spawnSync(orders,[],{cwd:tmp,input:Buffer.from("+,1,7\n+,1,7\n-,1\n?"),timeout:15000})
    assert.equal(sale.status,0)
    assert.equal(sale.stdout.toString(),"201,3,7\n201,3,7\n204,10,0\n200,10,0\n")
    rmSync(orders)
    const row = "x".repeat(8191)+"👍🏽你"
    const echoed = spawnSync(echo,[],{cwd:tmp,input:Buffer.from(row+"\r\n\n尾\r"),timeout:15000})
    assert.equal(echoed.status,0)
    assert.deepEqual(echoed.stdout,Buffer.from(row+"\n\n尾\r\n"))
    const truncated = spawnSync(echo,[],{cwd:tmp,input:Buffer.of(240,159),timeout:15000})
    assert.equal(truncated.status,65)
    assert.equal(truncated.stdout.length,0)
    rmSync(echo)
    const result = spawnSync(out,[],{cwd:tmp})
    assert.equal(result.status,42)
    rmSync(out)
  }
  console.log("ok  offline CLI, seed fallback, directory, manifest, package diagnostics and standalone console execution")
} finally {
  rmSync(tmp,{recursive:true,force:true})
}
