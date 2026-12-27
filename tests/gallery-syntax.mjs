// Exercise the JAL lexer itself, independently of font and host rendering.
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {openCompiler} from "../web/compiler.mjs"
import {sceneSource} from "../tools/ui-scene.mjs"
import {wasmRunner} from "../web/wasm-transport.mjs"
import {keywords,contextual} from "../tools/gallery-grammar.mjs"
const path=name=>new URL("../"+name,import.meta.url)
const read=name=>readFileSync(path(name))
const compile=await openCompiler(read("bin/jalc.wasm"))
const text=Buffer.from(sceneSource(path("gallery.jalproj"))).toString()
const start=text.lastIndexOf("main noalloc [running=0]")
assert(start>0)
const groups={
  B:"main buffer module use as record object role pure noalloc edit list snapshot rule",
  C:"when else each in next stop do fail catch defer fit keep",
  D:"read write print copy into from bits sum before self le32",
  E:"0b10_01 0xB_1 0Xdeadbeef 1_000 13.5e-3 2E+7 42",
  H:"u8 i8 u16 i16 u32 i32 u64 i64 u128 i128 f16 f32 f64 bool BigInt Decimal Point",
  M:"and or = := -> => .. == != < <= > >= ! + - * / % +% -% *% & | ^ << >> .* :: ?",
  N:"() {} ; , : [] .",P:"true false"
}
const context=["solve","complex","extern","export"]
const words=new Set([...Object.values(groups).join(" ").split(" "),...context])
for(const word of [...keywords,...contextual])assert(words.has(word),word)
let input="",expected=""
function add(s,style){
  input+=s
  expected+=style.repeat(Buffer.byteLength(s))
}
for(const [style,group] of Object.entries(groups)){
  for(const word of group.split(" ")){add(word,style);add("\n","A")}
}
for(const word of context){
  const prefix=word==="solve"||word==="complex"
  add(word,prefix?"C":"B"); add(" ","A"); add(prefix?"{":"add",prefix?"N":"A"); add("\n","A")
  add(word,"I"); add("()","N"); add("\n","A")
}
for(const [s,style] of [
  ["each","C"],[" ","A"],["complex","C"],[" ","A"],["?","M"],["x","O"],["\n","A"],
  ["u32","H"],[".","N"],["popcount","D"],["(","N"],["1","E"],[")","N"],["\n","A"],
  ["whenX _value read2 a","A"],["==","M"],["b ","A"],["value","O"],[":=","M"],["Window","J"],[".","N"],["readText","I"],["(","N"],
  ["e","A"],[".","N"],["kind","K"],[");","N"],[" ","A"],["0","E"],["..","M"],["4","E"],["\n","A"],
  ['"中文🌿 // when ','F'],["\\n\\r\\t\\0\\\"\\\\\\x41",'G'],[' end"',"F"],[" ","A"],["'","F"],["\\'","G"],["'","F"],
  ["\n","A"],["// \"未闭合的引号\" 42 补注","L"],["\n","A"],["le","D"],['"AB"',"F"],["\n","A"],
  ["u32","H"],[".","N"],["cast","D"],["(","N"],["3","E"],[")","N"]
])add(s,style)
const body=text.slice(0,start)+
  "main = {\n n=Memory.copy(edit excerpt[0..24576],"+JSON.stringify(input)+")?;\n"+
  " do prepareSyntax(n);\n do prepareSyntax(n);\n write from excerpt[tokenBase..tokenBase+n];\n"+
  " excerpt[0] -> 'z'; do prepareSyntax(n); write excerpt[tokenBase]; 0;\n}\n"
const wasm=compile(body,"wasm32",{release:true,stdlib:read("stdlib/Std.UI.jalpkg")})
const {bytes,status}=wasmRunner(new WebAssembly.Module(wasm)).run([])
assert.equal(status,0)
assert.equal(Buffer.from(bytes).toString(),expected+"A")
assert.equal(new Set(expected).size,16)
console.log("ok Gallery syntax, all keywords and contextual words, 16 styles, Unicode and cache invalidation")
