import {readFile, writeFile, mkdir} from 'node:fs/promises'
import {openCompiler} from '../web/compiler.mjs'

const file = path => new URL(path, import.meta.url)
const read = path => readFile(file(path), 'utf8')
const [compiler, html, css, js] = await Promise.all([
  readFile(file('../bin/jalc.wasm')),
  read('index.html'), read('style.css'), read('app.js')
])
const compile = await openCompiler(compiler)
const works = {}
for (const id of ['knot','bloom','orbit','dusk','coral','tide']) {
  const source = await read('works/' + id + '.jal')
  const bytes = compile(source)
  if (!WebAssembly.validate(bytes)) throw Error(id)
  works[id] = {source, wasm: Buffer.from(bytes).toString('base64')}
}
const data = JSON.stringify(works).replaceAll('<', '\\u003c')
await mkdir(file('../bin/'), {recursive:true})
const output = file('../bin/gallery.html')
await writeFile(output, html.replace('/* CSS */', () => css)
  .replace('/* APP */', () => 'const programs = ' + data + '\n' + js))
console.log(output.href)
