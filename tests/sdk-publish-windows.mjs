// Independent checks on the two unsigned Catalogue releases. No Windows SDK required.
import assert from "node:assert/strict"
import {createHash} from "node:crypto"
import {readFileSync} from "node:fs"
import {join} from "node:path"

function entries(zip) {
  const parts=new Map()
  let offset=0
  while (zip.readUInt32LE(offset)===0x04034b50) {
    assert.equal(zip.readUInt16LE(offset+8),0,"expected stored MSIX payload")
    const length=zip.readUInt32LE(offset+18)
    assert.equal(length,zip.readUInt32LE(offset+22))
    const namesize=zip.readUInt16LE(offset+26)
    const header=30+namesize+zip.readUInt16LE(offset+28)
    const name=zip.toString("utf8",offset+30,offset+30+namesize)
    assert(!parts.has(name))
    offset+=header
    const bytes=zip.subarray(offset,offset+length)
    assert.equal(bytes.length,length)
    parts.set(name,{header,bytes})
    offset+=length
  }
  assert.equal(zip.readUInt32LE(offset),0x02014b50)
  return parts
}

for (const [arch,machine] of [["x64",0x8664],["arm64",0xaa64]]) {
  const base=join(process.argv[2],"windows-"+arch,"Catalogue")
  const exe=readFileSync(base+".exe")
  const pe=exe.readUInt32LE(60)
  assert.equal(exe.readUInt32LE(pe),0x4550)
  assert.equal(exe.readUInt16LE(pe+4),machine)
  for (const field of ["VS_VERSION_INFO","Jalium 控件目录","Catalogue.exe","1.0.0.0"]) {
    assert(exe.includes(Buffer.from(field+"\0","utf16le")),field)
  }
  const parts=entries(readFileSync(base+".msix"))
  assert.deepEqual(parts.get("Catalogue.exe").bytes,exe)
  const xml=parts.get("AppxManifest.xml").bytes.toString()
  for (const field of ['Name="org.jalium.catalogue"','Publisher="CN=Jalium"','Version="1.0.0.0"',
    'ProcessorArchitecture="'+arch+'"','Executable="Catalogue.exe"','DisplayName="Jalium 控件目录"']) {
    assert(xml.includes(field),field)
  }
  for (const [icon,size] of [["icon",50],["tile",150],["small",44]]) {
    const {bytes}=parts.get(icon+".png")
    assert.deepEqual([bytes.readUInt32BE(16),bytes.readUInt32BE(20)],[size,size])
  }
  const blockMap=parts.get("AppxBlockMap.xml").bytes.toString()
  assert(parts.delete("[Content_Types].xml"))
  parts.delete("AppxBlockMap.xml")
  let blocks=0
  for (const [,name,size,header,body] of blockMap.matchAll(/<File Name="([^"]+)" Size="(\d+)" LfhSize="(\d+)">(.*?)<\/File>/gs)) {
    const {bytes,header:actual}=parts.get(name)
    assert.equal(actual,Number(header))
    assert.equal(bytes.length,Number(size))
    const hashes=[]
    for (let i=0;i<bytes.length;i+=65536) {
      hashes.push(createHash("sha256").update(bytes.subarray(i,i+65536)).digest("base64"))
    }
    assert.deepEqual(Array.from(body.matchAll(/<Block Hash="([^"]+)"\/>/g),m=>m[1]),hashes)
    parts.delete(name)
    blocks+=hashes.length
  }
  assert.equal(parts.size,0)
  console.log("ok  windows-"+arch+" PE version, MSIX payload, identity, icons and "+blocks+" SHA-256 blocks")
}
