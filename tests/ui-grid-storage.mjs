// All GridState clients share one caller-owned u32 buffer. Keep the hot
// fields, scroll controllers, event queue and merge records disjoint.
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"

const read=name=>readFileSync(new URL("../stdlib/ui/Grid"+name+".jal", import.meta.url),"utf8")
const offsets=src=>Array.from(src.matchAll(/^    (\w+)\s*=\s*(\d+);/gm),([,key,n])=>[key,Number(n)])
const state=read("State"),constants=Object.fromEntries(offsets(state))
const fields=(a,b)=>offsets(state.slice(state.indexOf("    "+a+"="),state.indexOf("    "+b+"=")))
const header=new Map()
function reserve(name,first,size=1){
  assert(Number.isInteger(first),name)
  for(let i=first;i<first+size;i++){
    assert(i>=0&&i<constants.headerWords,name+" outside GridState")
    assert(!header.has(i),name+" overlaps "+header.get(i)+" at "+i)
    header.set(i,name)
  }
}
for(const [name,index] of fields("capacity","scrollHorizontal"))reserve(name,index)
reserve("horizontal scroll",constants.scrollHorizontal,12)
reserve("vertical scroll",constants.scrollVertical,12)
const e=Object.fromEntries(offsets(read("Events")))
for(const k of ["_head","_length","_serial","_dropped"])reserve("events."+k,e[k])
for (const [owner,list] of [["Pan",["horizontal","vertical","residualX","residualY"]],
  ["Input",["_savedMode","_savedSize","_nextMode","_nextSize"]]]){
  const offsetsByName=Object.fromEntries(offsets(read(owner)))
  for(const k of list)reserve(owner+"."+k,offsetsByName[k])
}
reserve("events",e._first,e.capacity*6)
reserve("spans",constants.spanBase,constants.maxSpans*6)
for (const [from,to,count] of [["cKind","rKey",constants.colWords],["rKey","text",constants.rowWords]]){
  const seen=new Set()
  for(const [k,n] of fields(from,to)){
    assert(n>=0&&n<count&&!seen.has(n),k+" offset "+n)
    seen.add(n)
  }
}
console.log("ok  GridState",header.size,"disjoint header words,",constants.colWords,"column and",constants.rowWords,"row fields")
