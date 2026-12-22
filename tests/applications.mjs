// Exercise complete editing sessions against independent reference models.
import { strict as assert } from "node:assert"
import { existsSync, readFileSync as read, readdirSync } from "node:fs"
import { joinSources } from "../web/compiler.mjs"

const lines = xs => xs.join("\n") + "\n"
function random(seed) {
  return n => {
    seed = (Math.imul(seed,1664525) + 1013904223) >>> 0
    return Math.floor(seed / 4294967296 * n)
  }
}

// The reference operates on immutable JS strings, including UTF-8 examples.
// Splitting on the original needle gives non-overlapping matches only.
function documents(commands) {
  let docs = {}, undo, redo, output = ""
  function save(mark) {
    for (const name of Object.keys(docs).sort()) {
      const [dirty,text] = docs[name]
      if (mark) docs[name] = ["=",text]
      output += name + (mark ? "=" : dirty) + text + "\n"
    }
    if (mark) undo = redo = null
  }
  for (let i=0;i<commands.length;i++) {
    const [op,...args] = commands[i]
    if ("ABCD".includes(op)) {
      docs[op] = [args[0], args.slice(1).join("")]
      undo = redo = null
    } else if (op==="-" || op==="+") {
      if (op==="-" && undo) [docs,redo,undo] = [undo,docs,null]
      else if (op==="+" && redo) [docs,undo,redo] = [redo,docs,null]
      else output += "empty\n"
    } else if (op===">" || !args.length) save(op===">")
    else {
      const pattern = commands[++i]
      const value = op==="?" ? pattern : commands[++i]
      let count = 0, fits = true
      const next = {...docs}
      for (const name of args) {
        const chunks = docs[name][1].split(pattern)
        count += chunks.length - 1
        if (chunks.length === 1) continue
        const text = chunks.join(value)
        if (Buffer.byteLength(text)>4091) fits = false
        next[name] = ["*",text]
      }
      if (fits && count && pattern !== value) [undo,docs,redo] = [docs,next,null]
      output += (fits ? count : "capacity") + "\n"
    }
  }
  return output
}

function documentCases() {
  const tests = [
    ["A=北京北北京北","B*北京北京北","C=北京北","?ABC","北京北","/AB","北京北","·北京北","?","-","?","+",">"],
    ["A=aaaaa","B=ababa","C*","D=你好","/AB","aa","aaa","?","-","?","/ABD","aba","","?","-","?"],
    ["A=xxx","B="+"a".repeat(4091),"/A","x","a","/AB","a","aa","?","-","?"],
    ["A="+"x".repeat(4091),"/A","xx","","?","-","?","+",">"],
    ["A*ab","/A","a","xa","-","/A","ab","ab","+","?","-","?"],
    ["A=one","B*two","/B","two","abc","-","/A","one","1","+","?"],
    ["A=aaaa","/A","aa","","?","-","+","?",">","-"]
  ]
  const rnd = random(675)
  const alphabet = ["甲","乙","a","b","🕊","京","北","·","\t"]
  const text = len => Array.from({length:len},()=>alphabet[rnd(alphabet.length)]).join("")
  for(let run=0;run<128;run++) {
    const operations = Array.from("ABCD",x=>x+(rnd(2) ? "*" : "=")+text(5+rnd(38)))
    for(let step=0;step<20;step++) {
      const kind = rnd(8)
      if (kind<4) {
        const flags = 1+rnd(15)
        const selection = Array.from("ABCD").filter((_,i)=>flags & (1<<i)).join("")
        const needle = text(1+rnd(2))
        operations.push((kind===0?"?":"/")+selection,needle)
        if (kind) operations.push(kind===1?needle+text(1):text(rnd(5)))
      } else operations.push(["-","+","?",">"][kind-4])
    }
    operations.push("?")
    tests.push(operations)
  }
  return tests
}

// A scene is a list of disjoint intervals. Trial positions are enumerated
// independently of the language's in-place table and sorted before choosing.
function timeline() {
  let clips = [], undo, redo
  const save = () => clips.slice().sort((a,b)=>a.track-b.track||a.start-b.start)
    .map(c=>["A",c.id,c.track,c.start,c.length,c.offset].join(" ")+"\n").join("")
  function step(operation) {
    const [op,id,track,start,length,offset] = operation
    const current = clips.find(c=>c.id===id)
    const fail = "conflict\n"
    if(op==="P")return save()
    if(op==="U") {
      if (!undo) return fail
      ;[clips,redo,undo]=[undo,clips,null]
      return ""
    }
    if(op==="R") {
      if (!redo) return fail
      ;[clips,undo,redo]=[redo,clips,null]
      return ""
    }
    const neighbours = clips.filter(c=>c.id!==id&&c.track===track)
    const fits = (at,n) => at>=0 && at+n<=1000000 &&
      neighbours.every(c=>c.start>=at+n || c.start+c.length<=at)
    let next
    if(op==="A") {
      if(current||id>=32||track>=8||!length||offset+length>1000000||!fits(start,length)) return fail
      next = [...clips,{id,track,start,length,offset}]
    }
    if(op==="S") {
      const time=track, child=start
      if(!current||child>=32||clips.some(c=>c.id===child)) return fail
      const delta=time-current.start
      if(delta<=0||delta>=current.length)return fail
      next=clips.filter(c=>c!==current)
      next.push({...current,length:delta},
        {...current,id:child,start:time,length:current.length-delta,offset:current.offset+delta})
    }
    if(op==="M") {
      if(!current||track>=8)return fail
      const order = x=>Math.abs(x-start)
      const choices=neighbours.flatMap(c=>[c.start-current.length,c.start+c.length])
        .filter(x=>order(x)<=length && fits(x,current.length))
        .sort((x,y)=>order(x)-order(y)||x-y)
      const at=choices[0] ?? start
      if(!fits(at,current.length))return fail
      if(current.track===track&&current.start===at)return ""
      next=clips.map(c=>c===current?{...c,track,start:at}:c)
    }
    assert(next)
    undo=clips
    redo=null
    clips=next
    return ""
  }
  return {step,save}
}

function timelineCases() {
  const cases=[
    [["A",9,2,70,8,200],["A",0,0,10,50,100],["S",0,30,1],["M",1,2,39,2],["P"],["U"],["P"],["R"],["P"]],
    [["A",0,0,0,10,0],["A",1,1,0,5,0],["A",2,1,25,5,7],["M",0,1,10,5],["P"],["U"],["M",1,1,26,0],["R"],["P"]],
    [["A",31,7,999999,1,999999],["M",31,8,1,0],["S",31,999999,1],["S",31,1000000,2],["M",31,2,1000000,0],["P"]],
    [["A",1,0,1,5,0],["A",2,0,2,2,1],["A",3,0,0,1,0],["S",1,2,3],["U"],["U"],["P"],["R"],["R"],["P"]],
    // Split at a nonzero source offset, retain history across rejected
    // boundary edits, then move and reopen both sides of the cut.
    [["A",8,6,999990,10,999990],["S",8,999995,8],["S",8,999995,32],
     ["S",8,999995,31],["S",8,999995,1],["S",31,999994,1],["P"],
     ["U"],["P"],["R"],["P"],["M",31,7,0,0],["P"],["U"],["P"]],
    [["A",0,0,120,9,720],["S",0,122,1],["S",1,126,2],
     ["M",2,2,77,0],["M",1,2,72,2],["P"],["U"],["P"],["R"],["P"]],
    Array.from({length:32},(_,id)=>["A",31-id,id%8,id*15,14,0])
  ]
  const rnd=random(9931)
  for(let sample=0;sample<128;sample++) {
    const commands = Array.from({length:8},(_,i)=>["A",i,i%3,20*i,8+rnd(12),rnd(30)])
    for(let step=0;step<60;step++) {
      const op=rnd(8), id=rnd(14)
      if(op===0)commands.push(["A",id,rnd(4),rnd(100),rnd(16),rnd(21)])
      else if(op<4)commands.push(["M",id,rnd(4),rnd(165),rnd(19)])
      else if(op===4)commands.push(["S",id,id*20+1+rnd(9),8+rnd(8)])
      else commands.push([["U","R","P"][op-5]])
    }
    cases.push(commands)
  }
  return cases
}

export function verifyApplications({ all, compile, build, execute, format, host, run, source }) {
  const orders=joinSources(readdirSync("examples/orders").filter(p=>p.endsWith(".jal")).sort().map(p=>read("examples/orders/"+p)))
  const sizes={}, bodies={documents:source("documents"), timeline:source("timeline"), orders, resync:source("resync")}
  const apps={}
  for(const [name,text] of Object.entries(bodies)) {
    const local="bin/"+name
    const available=existsSync(local)
    const options={release:true}
    sizes[name]={}
    for(const target of all) {
      const image=build(text,target,options)
      format(target,image)
      assert.deepEqual(Buffer.from(compile(text,target,options)),image)
      sizes[name][target]=image.length
      if(available&&target===host)assert.deepEqual(read(local),image)
    }
    const wasm=build(text,"wasm32",options)
    const dev=build(text,"wasm32")
    apps[name]=(input,output,status=0,native=true)=>{
      const expected=[status,Buffer.from(output)]
      for(const binary of [wasm,dev])assert.deepEqual(execute(binary,Buffer.from(input)),expected,input.slice(0,96))
      if (native&&available)assert.deepEqual(run(local,Buffer.from(input),status).stdout,expected[1])
    }
  }
  const docs=documentCases(), tracks=timelineCases()
  for(const [i,commands] of docs.entries())apps.documents(lines(commands),documents(commands),0,i<12)
  for(const [input,output] of [["A=Hello\r\n?","A=Hello\n"],["B*x\n>B\n?\n","B=x\nB=x\n"],
                              ["A=a\nB*b\n/A\na\naa\n>A\n?\n","1\nA=aa\nA=aa\nB*b\n"]])apps.documents(input,output)
  for(const input of ["/\n","A!x\n","A=ab\n/AB\na\nx\n","A=ab\n/AA\na\nx\n",
                      "A=ab\n/A\n\nx\n","A=ab\n/A\na\n","A="+"x".repeat(4092)+"\n","E=x\n"]) {
    apps.documents(input,"",65)
  }
  for(const [i,commands] of tracks.entries()) {
    const model=timeline()
    const input=lines(commands.map(x=>x.join(" ")))
    const expected=commands.map(c=>model.step(c)).join("")
    apps.timeline(input,expected,0,i<10)
    const saved=model.save()
    apps.timeline(saved+"P\n",saved,0,i<10)
  }
  for(const input of ["A 3 2 0\n","M q 1 0 5\n","S 1 0 -1\n","A 0 1 1000001 1 0\n","A 0 1 0 1 1X\n","U xx\n","W\n"]) {
    apps.timeline(input,"",65)
  }
  apps.timeline("A  0\t3 0 10 0\r\nP","A 0 3 0 10 0\n")
  console.log("ok ",docs.length,"document sessions,",tracks.length,"timeline sessions and reloads")
  console.log("ok  single-file release bytes",JSON.stringify(sizes))
}
