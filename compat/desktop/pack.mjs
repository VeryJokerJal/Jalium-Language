// Private compatibility set for projects which still use the old desktop stream.
import {readFileSync as read} from "node:fs"
import {unpack,packStandard} from "../../tools/standard-package.mjs"
const sources=unpack(read(new URL("../../stdlib/Std.jalpkg",import.meta.url)))
for(const file of ["../../stdlib/ui/Window.jal","stdlib/ui/Desktop.jal"])
  sources.push(read(new URL(file,import.meta.url)))
process.stdout.write(packStandard(sources).bytes)
