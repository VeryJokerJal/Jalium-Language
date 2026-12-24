// Count one, two and three identical complete requests in fresh processes.
// The second and third must add the same number of instructions. Measuring
// the same data avoids changes in control flow or decimal output length.
import {strict as assert} from "node:assert"
import {readFileSync} from "node:fs"
import {machine} from "../../tests/isa/host.mjs"

for(const [compiler,group,target,raw,feed,want] of JSON.parse(readFileSync(0,"utf8"))){
  const image=Buffer.from(raw,"base64")
  const one=Buffer.from(feed,"base64"),answer=Buffer.from(want,"base64")
  const arm=target==="linux-arm64"&&group==="stream"
  const x64=target.endsWith("x64")
  for(const portable of arm||x64?[true,false]:[false]){
    const armHwcap=arm?(portable?0:0x20010):undefined
    const run=machine(target,image)
    const steps=[]
    for(let n=1;n<=3;n++) {
      const input=Buffer.concat(Array(n).fill(one))
      const r=run(input,{armHwcap,ssse3:!portable,pclmul:!portable,popcnt:!portable,
        chunk:1<<20,maxSteps:130000000})
      assert.equal(r.status,0)
      assert.deepEqual(r.stdout,Buffer.concat(Array(n).fill(answer)))
      steps.push(r.steps)
    }
    const extra=steps[1]-steps[0]
    assert.equal(extra,steps[2]-steps[1])
    console.log(JSON.stringify({compiler,group,target,portable,bytes:image.length,
      steps,extra,fixed:steps[0]-extra}))
  }
}
