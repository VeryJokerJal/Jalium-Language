// Keep the event loop driving both ends of the child's pipes. A compiler
// request (including the J0 program) often exceeds a single pipe buffer.
import { execFile } from "node:child_process"

export function runImage(path, args, input, {maxBuffer, timeout = 0}) {
  return new Promise((resolve, reject) => {
    let writeError
    const child = execFile(path, args, {encoding:"buffer", maxBuffer, timeout, windowsHide:true},
      (error, stdout, stderr) => {
        // Non-zero exit codes include expected language diagnostics.
        if (error && typeof error.code !== "number") return reject(error)
        if (writeError && !error) return reject(writeError)
        resolve({status:error?.code ?? 0, stdout, stderr})
      })
    child.stdin.on("error", error => { writeError = error })
    child.stdin.end(input)
  })
}
