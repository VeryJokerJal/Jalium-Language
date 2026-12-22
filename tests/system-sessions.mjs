// Editing only the import family must refresh both the Wasm import and the
// native private page, dispatcher, IAT, and script payload when applicable.
import {strict as assert} from "node:assert"
import {readFileSync} from "node:fs"
import {fileURLToPath} from "node:url"
import {openCompiler, targets} from "../web/compiler.mjs"
import {openSession} from "../web/session.mjs"
import {openNativeSession} from "../tools/native-session.mjs"

const edits=[
  "use Std.System;main=System.platform();",
  "use Std.System;main=System.platform()+tcp.port(1);",
  "main=tcp.port(1);",
  "main=42;",
  "use Std.System;main=System.capabilities();",
  "use Std.System;main=System.platform();"
]

export async function verifySystemSessions(selfWasm,compile,stdlib,native) {
  const options={stdlib}
  const openers=[target=>openSession(selfWasm,target,options)]
  if(native)openers.push(target=>openNativeSession(target,options))
  for(const target of Object.keys(targets)) {
    if(target==="check")continue
    for(const open of openers) {
      const session=await open(target)
      try {
        let previous=""
        for(const text of edits) {
          let first=0
          while(text[first]===previous[first] && first<text.length)first++
          const result=previous
            ? await session.edit(first,previous.length-first,text.slice(first))
            : await session.compile(text)
          assert.deepEqual(Buffer.from(result.bytes),Buffer.from(compile(text,target,options)),target+" "+text)
          previous=text
        }
      } finally { await session.close() }
    }
  }
  console.log("ok  system, TCP, mixed and empty imports across eight session targets")
}

if(process.argv[1]===fileURLToPath(import.meta.url)) {
  const read=name=>readFileSync(new URL("../"+name,import.meta.url))
  const wasm=read("bin/jalc.wasm")
  await verifySystemSessions(wasm,await openCompiler(wasm),read("stdlib/Std.jalpkg"),true)
}
