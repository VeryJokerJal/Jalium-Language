// The optional Node transport keeps one compiler process per session.
// Each request has a bounded binary response, even for non-text output.
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"
import { createSession } from "../web/session.mjs"

const binary = fileURLToPath(new URL(process.platform === "win32"
  ? "../bin/jalc.exe" : "../bin/jalc", import.meta.url))

export function openNativeSession(target = "wasm32", options, compiler = binary) {
  let child, chunks, done
  function start() {
    child = spawn(compiler, [], { stdio: ["pipe", "pipe", "inherit"] })
    done = new Promise(resolve => {
      child.once("error", error => resolve({ error }))
      child.once("close", (code, signal) => resolve({ code, signal }))
    })
    // Report early termination through the paired stdout response.
    child.stdin.on("error", () => {})
    chunks = child.stdout[Symbol.asyncIterator]()
    child.stdin.write(Buffer.of(64))
  }
  const imageLimit = 23 * 1024 * 1024
  const maxBytes = target === "macos-system" ? Math.ceil(imageLimit / 3) * 4 + 8192 : imageLimit
  return createSession(target, {
    async sendParts(request) {
      if (!child) start()
      child.stdin.cork()
      try {
        for (const part of request) if (part.length) child.stdin.write(part)
      } finally {
        child.stdin.uncork()
      }
      const header = Buffer.alloc(14)
      const parts = []
      let length = 0, total = 0
      for (;;) {
        const chunk = await chunks.next()
        if (chunk.done) {
          const result = await done
          if (result.error) throw result.error
          if (result.code === 65 && length) return Buffer.concat(parts, length)
          throw new Error("Compiler stopped " + (result.signal ?? result.code))
        }
        const bytes = chunk.value
        if (length < 14) bytes.copy(header, length, 0, 14 - length)
        parts.push(bytes)
        length += bytes.length
        if (header[0] === 64 && length >= 14) {
          total = 14 + header.readUInt32LE(1)
          if (total > 14 + maxBytes || length > total) throw new Error("Invalid image length")
          if (length === total) return Buffer.concat(parts, length)
        } else if (length > 4096) {
          throw new Error("Invalid compiler response")
        }
      }
    },
    // Stop only the process owned by this session. reset() waits for
    // its pipes to close before another request can start a fresh compiler.
    cancel() {
      if (child && child.exitCode === null && child.signalCode === null) child.kill()
    },
    async reset() {
      if (!child) return
      child.stdin.end(Buffer.of(81))
      child.stdout.resume()
      await done
      child = chunks = done = null
    }
  }, options)
}
