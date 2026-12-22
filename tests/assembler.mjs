// Both assemblers must follow full names across hash collisions and a
// wrap to the beginning of the table. Check the computed addresses using
// fixed-width J0 references, independently of either implementation.
import {strict as assert} from "node:assert"

function colliding(mod) {
  const result=[]
  for(let n=0; n<2_000_000 && result.length<12; ++n) {
    const name="same_prefix_"+String(n).padStart(7,"0")
    let h=0
    for(let j=0; j<name.length; ++j)h=(Math.imul(131,h)+name.charCodeAt(j))>>>0
    if(h%mod===mod-1)result.push(name)
  }
  assert.equal(result.length,12)
  return result
}

export function verifyAssembly({assemble, execute, wasmAssembler, native}) {
  let count=0
  function check(text,status=0,expected=""){
    const result=Buffer.from(expected)
    const [code,bytes]=execute(wasmAssembler,Buffer.from(text))
    assert.equal(code,status)
    assert.deepEqual(bytes,result)
    assert.deepEqual(assemble(text,status),result)
    if(native)assert.deepEqual(native(text,status),result)
    count++
  }
  const names=[...new Set([...colliding(4095),...colliding(8192)])]
  const prefix=names.map(s=>"@"+s).join(" ")
  const suffix=names.map(s=>":"+s+" =61").reverse().join(" ")
  const positions=names.map((_,i)=>String(9*names.length-1-i).padStart(7,"0"))
  check(prefix+" "+suffix+" "+prefix,0,positions.join(" ")+" "+"a".repeat(names.length)+positions.join(" ")+" ")
  check(prefix,66)
  check(suffix+" :"+names[0],65)
  const longest="a".repeat(247)
  check("&"+longest+" :"+longest,0,"0000008(")
  check(":"+longest+"x",65)
  const full=Array.from({length:4095},(_,i)=>":l"+i).join(" ")
  check(full+" @l0 >l4094",0,"0000000 0000000_")
  check(full+" :one_more",65)
  check(full+" :l4094",65)
  console.log("ok ",count,"assembler address, collision and capacity cases")
}
