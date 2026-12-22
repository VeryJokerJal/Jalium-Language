// Run only to update the pinned table. Input: Unicode 17.0.0 UCD directory
// with auxiliary/GraphemeBreakProperty.txt, emoji/emoji-data.txt and
// DerivedCoreProperties.txt. See stdlib/unicode/LICENSE.txt.
import {readFileSync, writeFileSync} from "node:fs"
import {join} from "node:path"
import {strict as assert} from "node:assert"

const props = new Uint8Array(0x110000)
const classes = ["Other","CR","LF","Control","Extend","ZWJ","Regional_Indicator",
                 "Prepend","SpacingMark","L","V","T","LV","LVT"]
const indic = ["None","Consonant","Extend","Linker"]
function load(file, value) {
  const txt = readFileSync(join(process.argv[2], file), "utf8")
  assert(txt.slice(0, 1000).includes("17.0"))
  for (const line of txt.split("\n")) {
    const [range, field, extra] = line.split("#")[0].split(";").map(s => s.trim())
    if (!range) continue
    const flag = value(field, extra)
    assert(flag >= 0)
    const [lo, hi = lo] = range.split("..").map(x => parseInt(x,16))
    for (let i=lo; i<=hi; i++) props[i] |= flag
  }
}
load("auxiliary/GraphemeBreakProperty.txt", name => classes.indexOf(name))
load("emoji/emoji-data.txt", name => name === "Extended_Pictographic" ? 16 : 0)
load("DerivedCoreProperties.txt", (name, v) => name === "InCB" ? indic.indexOf(v) << 5 : 0)
// Hangul syllables alternate LV and LVT algorithmically.
props.fill(0,0xac00,0xd7a4)
const out = []
for (let cp = 0; cp < props.length; cp++) {
  if (props[cp] === props[cp-1]) continue
  out.push(cp & 255, (cp >>> 8) & 255, cp >>> 16, props[cp])
}
const text = out.map(n => "\\x" + n.toString(16).padStart(2,"0")).join("")
const source = new URL("../stdlib/src/Text.jal", import.meta.url)
const original = readFileSync(source, "utf8")
assert(original.includes('    breakTable = "'))
writeFileSync(source, original.replace(/    breakTable = ".*";/, () => '    breakTable = "' + text + '";'))
