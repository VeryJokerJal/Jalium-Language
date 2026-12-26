// Regenerate the seed's edit, guard, entry register, I/O, fixed-store
// and loop lowering in memory. This developer tool is separate from
// bootstrap. It uses a working Jalium compiler to emit the instruction
// stream. No executable, object or compiler cache is written.
import {readFileSync,readdirSync,writeFileSync} from "node:fs"
import {strict as assert} from "node:assert"
import {openCompiler} from "../web/compiler.mjs"

const root=new URL("../",import.meta.url)
const files=new URL("compiler/self/",root)
const compiler=readdirSync(files).filter(f=>f.endsWith(".jal")).sort()
  .map(f=>readFileSync(new URL(f,files),"utf8")).join("")
const compile=await openCompiler(readFileSync(new URL("bin/jalc.wasm",root)))
const log=`
    do decimal(here()); write 32;
    nameDump [i=0] = {
        !isWord(mem[mem[id:le32]+i]) => 0;
        write mem[mem[id:le32]+i]; next i+1;
    };
    write 10; do compileDefinition(id);`
const pos=compiler.lastIndexOf("    do frontEnd(goal);")
assert(pos>0&&compiler.includes("do compileDefinition(id);"))
const probe=compiler.slice(0,pos).replace("do compileDefinition(id);",log)+`    do frontEnd(goal); write 0;
    write from mem[Layout.instructions..Layout.instructions+here()];
    0;
}`
const parse=await openCompiler(compile(probe,"wasm32"))
const bytes=Buffer.from(parse(compiler,"linux-arm64"))
const separator=bytes.indexOf(0)
assert(separator>0)
const names=new Map(bytes.toString("ascii",0,separator).trim().split("\n").map(line=>{
  const [address,name]=line.split(" ")
  return [Number(address),name]
}))
const code=bytes.subarray(separator+1)
const functions=new Map()
let owner
for(let pc=10;pc<code.length;pc+=5) {
  const op=code[pc],arg=code.readUInt32LE(pc+1)
  if(op===70) {
    const name=names.get(pc)
    if(!name){owner=null;continue}
    owner={name,pc,count:(arg>>>8)&255,slots:arg&255,body:[]}
    functions.set(name,owner)
  }else if(owner)owner.body.push([pc,op,arg])
}

// These helpers share word arithmetic, but the seed uses a different
// scratch layout and clobbers named J0 registers. The seed shares frame
// storage between non-overlapping helpers in the newer planners.
const memoryPass=/^(?:bitRange\w*|memory(?:Align|Reference|Word|Owner|Expression|Loop|Uses|Start|Closed|Move|Fuse|Init\w*|View\w*)|fuseMemoryLoops|histogram(?:Edge|Plan|Area|UpdatePlan)|(?:arm|x)Histogram\w*|armStream\w*|armPinLocals)$/
const existing=/^accessLimit$|^fixedEndRange$|^joinRecordReads$|^walk(Sum|Accumulate|Loop|Series|Plan)$|^residue(Prefix|Operand|Count|Guard|Series)$|^armDiv(Words|Test|Const)$|^scan(DigitWindow|Op|End|Nine|Pairs|Final|Parse|Width|Widths|Bias|Format|Leaf|CountVectors|Count|Loop|PairSlots|RangeVectors|Ranges|Equal|Return|Fold|Clear)$|^pairAdd|^roleArm|^roleRegister$|^roleWord$|^treeSum|^fp[A-Z]|^wideInt[A-Z]|^finite[A-Z]|^armSplatByte$|^adjacent[A-Z]|^(eachOutput|eachOutputSimple|selectStatus|fixedArgs|armProductArg|armProductSum|checkedLeaf|extentClosed|extentLimit|inputHead|seriesTriangle|polynomialSeries|fixedSeries|checkedSeries|affineLoop|affineSeries|affineFixed|affineArm|affineX|affineInputs)$|^(chain|armChain|flow|armFlow|xFlow|armPin|xPin|armSum)|^(foldedCall|fullyFolded|editPrimitive|editPrimitiveEnd|armDeadReceiver|following|armOpBits|integerOverflow|armLawPlan|armLawReg|regOperation|inlineOperator|checkedOperator|wordOperator|simpleOperator|nativeGuard|developmentGuards|fix|nativeUpdate|nativeModify|comparison|armLogic|armPinField)$/
const selected=name=>existing.test(name)||memoryPass.test(name)
const adapters={
  // J0 has a smaller instruction arena, no directory or C ABI mode,
  // and keeps the program's writable extent at 432 instead of 192.
  capacity:"'432@",reserveHistogram:"'432:0",directory:"'0",cAbiMode:"'0",nativeTables:"'0",
  label:"'65536+@",setLabel:"'\\65536+:0",inRegisterFrame:"'8484@0=0=",

  // The front end uses relative JIR offsets. Both emitters return the
  // instruction address preceding the append. R is the J0 instruction cursor.
  isDarwin:"'416@109= '416@100=| '416@115=|",bufferCount:"'496@",automatic:"&automatic",
  frameEnd:"'X &frame_end 'x",isRelease:"'492@0=0=",
  windowHandler:"'468",
  armSpill:"&arm_spill '0",destination:"'A &destination",
  armPackArgs:"'Y &arm_pack_args '0",armDepth:"'460@",uleb:"&uleb '0",sleb:"&sleb '0",
  emit:"'\\ &emit 'r5-",simple:"&simple 'r5-",seriesSeek:"'R0",remember:"&view_temp '0",
  // Only the native planner is translated to J0. The Wasm path is
  // used while proving scalar substitutions in the self-hosted compiler.
  isArm:"'416@109= '416@115=| '416@97=| '416@118=|",isWasm:"'0",isWindows:"'h118= 'h119=|",tcpUsed:"'8388@",
  // J0 uses absolute image addresses. Arm branches take the target
  // in A and the instruction on the stack, with I at the current op.
  entryBody:"'476@",armHalt:"&arm_halt '0",
  armExit:"&arm_exit '0",armUpper:"'\\X &arm_upper '0",
  read32:"'@",armBranch:"'ZA, 'z &arm_branch '0",armFalse:"&arm_false",
  registerSlot:"&register_slot",xParam:"&x_param",xTimes:"&x_times '0",xSmallImm:"&x_small_imm '0",
  armFailureReturn:"&arm_failure_return '0",xFailureReturn:"'\\A &x_failure_return '0",
  armReturn:"'A &arm_return '0",armEntryReg:"&arm_entry_reg",armPlaced:"&arm_placed",armStepBits:"'8604: &arm_step_bits '0",
  armShiftBits:"'AZ '8604: &arm_shift_bits '0",
  entry:"'4194305@",here:"'r",labelBase:"'65536",position:"'p",seek:"'?P",
  byte8:"&byte8 '0",word16:"&word16 '0",word32:"&word32 '0",image32:"'\\:0",combine:"&combine '0",
  knownAddress:"'AZY &known_address",armFixed:"'XYZ &arm_fixed '0",
  // nativeUpdate only emits xTrap for ADD and SUB with unsigned carry (2).
  // The seed selects this condition from the synthesized arithmetic opcode.
  xResidueZero:"'70 '4 &x_trap '0",
  xBoundsTrap:"'71 '3 &x_trap '0",xZeroTrap:"'71 '4 &x_trap '0",xNegTrap:"'71 '0 &x_trap '0",
  armReadResult:"'1 '460: '0",consumeReadResult:"'0 '460: '0",xHalt:"&x_halt '0",
  sharedIO:"'T &shared_io",armIO:"'T &arm_io '0",xTransfer:"'T &x_transfer '0",
  armTransferLoop:"'T &arm_transfer_loop '0",xTransferLoop:"'T &x_transfer_loop '0",
  xRegPair:"'YX &x_reg_pair '0",xRegImm:"'ZYX &x_reg_imm '0",xValidRange:"&x_valid_range '0",xExitTail:"&x_exit_tail '0",
  xFalse:"'T &x_false",xJump:"'A &x_jump '0",
  xLocal:"&x_local '0",xStep:"&x_step '0",xTrap:"', '144T '71= '[ '141T '] &x_overflow '0",xFixedField:"'\\Y &x_fixed_field '0",
  armPacked:"&arm_packed",armMask:"&arm_mask",armOffset:"&arm_offset",armBitIndex:"&arm_bit_index",
  armLiteral:"'YX &arm_reg_lit '0",armLocal:"'XAT &arm_local '0",
  recordWidth:"&record_width",armRowAddress:"', 'XA &arm_row_address '0",
  armCompareLimit:"'\\X &arm_compare_limit '0",
  armBounds:"'\\X &arm_bounds '0",armAddress:"'YX &arm_address '0",
  stride:"&stride",isList:"&is_list",bufferSize:"&region_size",bufferBase:"&region_base",
  constantOp:"'b '64800: 'o '64804: 'BAO &constant_op '64804@O '64800@B",
  freshChecked:"'8620: '8616: 'Y &fresh_checked '8504@*",
  regPlan:"'Y '8512Z &reg_plan '8504@*",
  armDivZero:"'?872415232+ '\\889192448+ &arm_trap70 '0",
  armTrap:"'YX '144T '71= '[ '141T '] 'x 'y &arm_overflow '0"
}
const symbols={1:"=",2:"=0=",3:">0=",4:"<0=",5:"`",6:"~",82:")",100:",",108:".",111:"@",112:"\\:",118:"\\;",120:"!",141:"+",142:"-",143:"*"}
for(const c of "+-*%/&|^<>")symbols[c.charCodeAt(0)]=c
const quote=n=>"'"+n
const mark="# Generated by tools/edit-lowering.mjs"
const last="# End generated edit lowering"
const lines=[mark]
// Each quoted JAS token emits one trailing space. Pack adjacent J0
// operations without merging decimal literals. References and labels
// remain independent tokens, including at line boundaries.
function put(words){
  for(const token of words.split(" ")){
    const prev=lines.at(-1)
    if(prev.startsWith(":")||prev.length+token.length>=110)lines.push(token)
    else if(token[0]==="'"&&prev[prev.lastIndexOf(" ")+1]==="'"&&
            !(/\d$/.test(prev)&&/^'\d/.test(token)))lines[lines.length-1]+=token.slice(1)
    else lines[lines.length-1]+=" "+token
  }
}
function scalar(arg) {
  const op=arg>>>13
  return quote(arg&8191)+"+-*&|^`~"[op]
}
const references=new Map()
// Assign new helpers after the existing native scratch slots. The
// generated J0 uses these same addresses irrespective of source order.
const helpers=[...functions].filter(([name])=>selected(name))
const additions=["fixedSeries","checkedSeries","armPinPair","inputHead","extentClosed","extentLimit","checkedLeaf","armProductArg","armProductSum","fixedArgs","selectStatus","armPinTrim","seriesTriangle","polynomialSeries","xPinProduct","eachOutput","eachOutputSimple","fpCompare","fpArmFalse","fpArmOp","fpArm","fpXLoad","fpX","fpWLocal","fpWJoin","fpWasm","fpPut","fpGeneral","fpDouble","fpPair","fpInit","fpJump","fpMath","fpAssign","fpSmall","fpScalar","fpStep","fpEnd","fpLabel","fpCommit","fpLeaf","treeSumStep","treeSumCall","treeSum","treeSumGuard","chainByteItem","chainByteShift","chainByteField","chainByteReady","armChainByteSetup","armChainByteStep","armChainBytes","roleRegister","roleWord","roleArmValue","roleArmChoose","roleArmLeaf","pairAddReg","pairAddLeaf","armPinFields","armPinResult","fpMerge","scanOp","scanEnd","scanParse","scanLeaf","scanWidth","scanWidths","scanBias","scanFormat","scanCountVectors","scanCount","scanLoop","scanPairSlots","scanRanges","armDivWords","armDivConst","armDivTest","armPinRow","armPinAppendReg","armPinAppend","armPinGrowth","armPinListRead","scanEqual","scanReturn","scanFold","armPinFieldTarget","armPinLoadFields","xPinClear","scanClear","armPinShiftBits","armPinSink","armPinShift","armPinShiftCall","armPinGuard","scanNine","scanPairs","scanFinal","armPinLineSet","armPinLineCopy","armPinLineOp","armPinLines","armPinLineInit","armPinLineReg","armPinLineWrite","armPinLineLoop","armPinGatherAccess","armPinGatherOp","armPinGatherWrite","armPinGather","fpSelect","fpResolve","fpPlan","fpPackCalls","fpPackOp","fpPackArgs","fpPackRun","fpPackShape","fpPackInputs","fpPackWord","fpPackSlots","fpPackRead","fpPackBody","fpPackGuard","fpPackLoop","fpBatch","armPinRowMath","armPinRowCompare","armPinRowTests","armPinRowScan","armPinProbe","armPinWinSlot","armPinWinStack","armPinWinGet","armPinWinImm","armPinWinMath","armPinWinStore","armPinWinMemory","armPinWinPlan","armPinWinWrite","armPinWindow","armPinWinBias","armPinWinSave","armPinWinPair","armPinShiftCount","armPinWinShift","roleArmPlan","pairAddPlan","armPinWinDest","armPinWinList","armPinWinWide","armPinWinRole","armPinWinCopy","roleArmInput","fpRangeInput","fpRangeEmit","fpRange","fpImmediate","flowInvariant","flowInvariantTarget","armPinProduct","armPinChecked","armPinFacts","armPinMatchCmp","armPinMatchVectors","armPinMatches","armPinRowWord","armPinRowPlan","armPinWinRow","armPinWinIncrement","fpPackCommon","armPinWinChoice","armPinWinTest","armPinWinOutput","armPinCallRun","armPinRecord","armPinCycleSum","armPinCyclePlan","armPinCycleHead","residuePrefix","residueOperand","residueCount","residueGuard","residueSeries","armPinResidue","xPinResidue","armPinDivTerm","armPinDivTerms","armPinDivPlan","armPinDivMark","armPinDivSweep","armPinDivCovered","armPinDivComplete","armPinDivKnown","armPinDivSubtract","armPinDivQuotients","armPinDivEmit","armPinDivRange","armPinEqualPlan","armPinFindPlan","armPinFindBody","armPinFind","armPinFindCheck","armPinFindGrow","armPinFindFixed","armPinFindHashes","armPinFindLoop","armPinFindBatch","armPinFill","xPinFill","armPinExtend","xPinAppend","armPinAppendPlan","armPinDisplacePlan","armPinDisplace","armPinMapPairs","armPinWidePlan","armPinWideAddress","armPinWideLeaf","armPinTreeAppend","armPinTreePlan","armPinTreeChildren","armPinTreeSeven","armPinTree","armPinPostorder","armPinPostSum","armPinVisit","armPinSquarePlan","armPinSquareVectors","armPinSquareLoop","armPinSquares","armPinned","armPinLoop","armPinRange","armPinWin","armPinTest","armPinCompute","armPinSource","armPinAddress","armPinModify","armPinLoad","armPinOffset","armPinBase","armPinSlice","armPinClosed","armPinChoiceReg","armPinChoice","armPinLeafExpr","treeSumBinary","treeSumLinear","armPinFindFold","armPinRekeyHashes","armPinRekey","armPinWalkAdd","armPinWalkRepeat","armPinWalkHistory","armPinWalkSpan","armPinWalk","walkSum","walkAccumulate","walkLoop","walkPlan","walkSeries","armPinCycleWide","armPinCycleFlush","armPinAluImmediate","armPinStepOp","armPinRoleStep","armPinBound","armPinScale","armPinDead","armPinFeed","armPinMaybeByte","armPinFinal","scanRangeVectors","scanDigitWindow","joinRecordReads","roleArmSchedule","roleArmParity","fixedEndRange","armPinOnce","xPinOnce","armPinMoveBytes","armPinFrontCopy","xPinFrontCopy","armPinCopyPlan","armPinReadGuard","armPinReadTarget","armPinReadTail","xPinReadTail","armPinPower","armPinCycleBits","xPinCycleSum","xPinCycleHeader","xPinListPair","xPinPairUpdate","xPinRecord","pairAddAccumulates","xPinRoleOp","xPinRoleHome","xPinRoleCopy","xPinRoleValue","xPinRoleMethods","xPinRoleAccess","xPinRoleInline","xPinIndexedPair","xPinPairMask","xPinCycleLookup","xPinCycleBody","armPinLinux","armPinSyscall","roleArmConstructor","armPinRepeatLoad","xPinPairBounds","xPinCycleAdvance","armPinRunPlan","armPinRunAdd","xPinRunPlan","xPinRunAdd","xPinLinuxMap","accessLimit","xPinIndexedStore","xPinStore","xPinScale","xPinAccess","armPinSplitKey","armPinEmitKey"]
for(const [name] of helpers)if(memoryPass.test(name))additions.push(name)
const order=name=>additions.includes(name)?2+additions.indexOf(name):Number(name.startsWith("affine"))
helpers.sort(([a],[b])=>order(a)-order(b))
// The original helpers use fixed private slots. New planners form an
// acyclic call graph below the instruction dispatch. Place each frame
// above every reachable callee frame. Siblings can reuse those words.
// Some J0 transfer adapters call back into the generated routines.
// Include those edges to avoid overwriting a caller's live scratch.
// Compute the transitive size through older helpers as well.
const shared=new Set(additions.slice(additions.indexOf("fpPackCalls")))
for(const [name] of helpers)if(/^(wideInt|finite|adjacent)/.test(name))shared.add(name)
const sizes=new Map(),visiting=new Set()
for(const [name,{body}] of helpers){
  const direct=new Set()
  for(const [,op,arg] of body){
    if(op!==99)continue
    const callee=names.get(arg)
    if(selected(callee))direct.add(callee)
    if(callee==="armTransferLoop"||callee==="armIO")direct.add("armPinLoop")
    if(callee==="armIO")direct.add("armPinOnce")
    if(callee==="xTransfer")direct.add("xPinOnce")
  }
  references.set(name,direct)
}
function depth(name){
  if(sizes.has(name))return sizes.get(name)
  assert(!visiting.has(name)&&references.has(name),"recursive or missing "+name)
  visiting.add(name)
  const {count,slots}=functions.get(name)
  let bytes=0
  for(const dep of references.get(name))bytes=Math.max(bytes,depth(dep))
  if(shared.has(name))bytes+=(count+slots)*4
  visiting.delete(name)
  sizes.set(name,bytes)
  return bytes
}
let fixed=56000
const offsets=new Map()
for(const [name,{count,slots}] of helpers){
  depth(name)
  if(!shared.has(name)){
    offsets.set(name,fixed)
    fixed+=4*(count+slots)
  }
}
assert(fixed+Math.max(...sizes.values())<=64800,"seed frame area exhausted")
// Only helpers that transitively read stable J0 registers or call
// other verified helpers can borrow these registers. Save the old
// values on the J0 stack and exchange them past the single result
// on every return. Prefer slots used repeatedly in a loop.
const preserves=new Map()
function preservesLocals(name) {
  if(!preserves.has(name)){
    const ok=functions.get(name).body.every(([,op,arg])=>{
      if(op!==99)return true
      const child=names.get(arg)
      if(references.has(child))return preservesLocals(child)
      const code=adapters[child]
      return typeof code==="string"&&/^'[pr0-9@:\\]+$/.test(code)
    })
    preserves.set(name,ok)
  }
  return preserves.get(name)
}
function loopSlots(name,body){
  const regs=new Map()
  const ranges=body.filter(([pc,op,dest])=>(op===74||op===90)&&dest<pc)
  if(!ranges.length||!preservesLocals(name))return regs
  const weight=new Map()
  const use=i=>weight.set(i,(weight.get(i)??0)+1)
  for(const [pc,op,arg] of body){
    if(!ranges.some(([last,,first])=>first<=pc&&pc<=last))continue
    if(op===103||op===115||op===71||op===83)use(arg)
    if(op===65){use(arg&255);use(arg&255)}
    if(op===130){use(arg&255);if(arg&32768)use((arg>>>16)&255)}
  }
  const pool="cdefgnou"
  for(const [slot,n] of [...weight].sort((a,b)=>b[1]-a[1])){
    if(n<2||regs.size===pool.length)break
    regs.set(slot,pool[regs.size])
  }
  return regs
}
for(const [name,{pc,count,slots,body}] of helpers){
  const base=offsets.get(name)??(fixed+depth(name)-4*(count+slots))
  const addr=slot=>{
    assert(slot>128&&slot<=128+count||slot>0&&slot<=slots,name+" slot "+slot)
    return quote(base+4*(slot>128?slot-129:count+slot-1))
  }
  const regs=loopSlots(name,body)
  const load=i=>regs.has(i)?quote(regs.get(i)):addr(i)+"@"
  const store=i=>regs.has(i)?quote(regs.get(i).toUpperCase()):addr(i)+":"
  const restore=quote([...regs.values()].reverse().map(r=>"\\"+r.toUpperCase()).join("")+")")
  const sub=arg=>{
    const op=symbols[(arg>>>8)&127]
    assert(op,name+" packed slot")
    return load(arg&255)+op
  }
  const label=at=>"ec_"+name+"_"+(at-pc)/5
  // J0 skips a false arm by scanning balanced brackets. Keep explicit
  // jumps across nested intervals and long skips. A closing bracket is a
  // no-op, including on paths entering from other blocks.
  const guards=new Map(),otherwise=new Map(),ends=new Map(),labels=new Set(),open=[]
  const omit=new Set(),incoming=new Map(),returns=new Set(),shortAnswers=new Map()
  for(const [,op,goal] of body){
    if(op===74||op===90)incoming.set(goal,(incoming.get(goal)??0)+1)
  }
  for(const [i,[at,op,goal]] of body.entries()){
    while(open.length&&open.at(-1)<=at)open.pop()
    if(omit.has(at)||otherwise.has(at)||op!==74&&op!==90)continue
    const j=i+(goal-at)/5
    assert.equal(body[j]?.[0],goal,name+" jump outside body")
    if(op===74&&goal===at+5){omit.add(at);continue}
    if(op===74&&body[j][1]===82){returns.add(at);continue}
    // Use balanced skips for up to 160 JIR instructions. This saves
    // names in the fixed seed table while bounding the J0 scan.
    const fits=end=>end>=at+10&&end<=at+5*160&&(!open.length||end<=open.at(-1))
    const guard=(end,token)=>{
      guards.set(at,token)
      open.push(end)
      ends.set(end,(ends.get(end)??0)+1)
    }
    // For A or B, keep a 1 on the true path. For A and B, a false
    // predicate is already zero. Evaluate only the live right operand.
    // Never remove a block another edge could have entered.
    if(op===90&&j===i+3&&body[i+1][1]===105&&body[i+1][2]===1&&body[i+2][1]===74
       &&body[i+2][2]>goal&&fits(body[i+2][2])&&!incoming.has(at+5)&&!incoming.has(at+10)){
      omit.add(at+5)
      omit.add(at+10)
      guard(body[i+2][2],"'1\\0=[,")
    }else if(op===90&&j>=i+3&&body[j][1]===105&&body[j][2]===0&&body[j-1][1]===74
       &&body[j-1][2]===goal+5&&fits(goal+5)&&incoming.get(goal)===1&&!incoming.has(goal-5)){
      omit.add(goal-5)
      omit.add(goal)
      guard(goal+5,"'?[,")
    }else if(op===90&&j>=i+2&&body[j-1][1]===74&&!omit.has(goal-5)&&
             !otherwise.has(goal-5)&&body[j-1][2]>goal&&fits(body[j-1][2])){
      // A forward diamond can use two balanced tests. Keep one on
      // the false path, replacing it with zero after the true arm.
      // A jump to either arm's body still sees the same stack height.
      guard(body[j-1][2],"'1\\[,")
      open.push(goal-5)
      otherwise.set(goal-5,"'0][")
    }else if(op===90&&otherwise.has(goal-5)&&open.at(-1)===goal-5&&
             !ends.has(goal-5)&&goal>=at+10&&goal<=at+5*160){
      // More tests may enter the same else arm. Nest each test inside
      // the first, with its own 1 on the false path. Close them after
      // the true arm's zero, before the single shared else test.
      // Never jump through an earlier closing bracket at goal-5.
      guards.set(at,"'1\\[,")
      otherwise.set(goal-5,otherwise.get(goal-5).replace("][","]]["))
    }else if(op===90&&body[j-1]?.[1]===90&&body[j-1][2]>goal&&fits(goal-5)){
      // The next predicate falls through to this edge's destination.
      // If this predicate is false, retain a 1 so the next test also
      // falls through. Otherwise replace it with the computed operand.
      // End the skip *before* that test so its own skip can be nested.
      guard(goal-5,"'1\\[,")
    // An unconditional forward branch can use the same bounded
    // scan. Supply the false value explicitly to leave the stack intact.
    }else if(fits(goal))guard(goal,op===90?"'[":"'0[")
    // An unstructured jump to a one-digit answer followed by RET
    // need not reserve another JAS label. Use this helper's own
    // epilogue so pinned locals are restored on the taken edge.
    else if(body[j][1]===105&&body[j][2]<=9&&body[j+1]?.[1]===82){
      shortAnswers.set(at,body[j][2])
    }else labels.add(goal)
  }
  lines.push(":ec_"+name)
  for(let i=0;i<count;i++)put(addr(129+i)+":")
  for(const [slot,r] of regs){
    put(quote(r))
    if(slot>128)put(addr(slot)+"@"+r.toUpperCase())
  }
  for(const [at,op,value] of body){
    if(ends.has(at))put("'"+"]".repeat(ends.get(at)))
    if(labels.has(at))lines.push(":"+label(at))
    if(op===0||omit.has(at))continue
    if(otherwise.has(at)){put(otherwise.get(at));continue}
    if(returns.has(at)||op===82){put(restore);continue}
    if(shortAnswers.has(at)){
      if(op===90)put("'0=[")
      put(quote(shortAnswers.get(at)))
      put(restore)
      if(op===90)put("']")
      continue
    }
    if(op===99){
      const dep=names.get(value)
      if(selected(dep)){
        put("&ec_"+dep)
      }else{
        assert(dep&&Object.hasOwn(adapters,dep),name+" missing adapter "+dep)
        put(adapters[dep])
      }
    }else if(guards.has(at))put(guards.get(at))
    else if(op===90)put("'0=[ >"+label(value)+" ']")
    else if(op===74)put(">"+label(value))
    else if(op===65){
      const slot=value&255
      assert((value>>>20)<=2)
      put(load(slot)+" "+quote((value>>>8)&4095)+"+-*"[value>>>20]+" "+store(slot))
    }else if(op===105){
      // JIR operands in the seed live at 4 MiB. The self-hosted
      // compiler emits the two base addresses for its inlined readers.
      // The seed's cursor P is absolute. read32 inlines the image base.
      if((name==="armPinRead"||name==="xPinJump") && value===41*2**20) {
        put(quote(0))
        continue
      }
      put(quote(value===29*2**20||value===29*2**20+1 ? value-25*2**20 : value))
    }else if(op===103||op===115||op===71||op===83)put(op===103||op===71?load(value):store(value))
    else if(op===130){
      put(sub(value))
      put((value&32768)!==0?sub(value>>>16):scalar(value>>>16))
    }else if(op===97||op===80){put(scalar(value&65535));put(scalar(value>>>16))}
    else{
      assert(Object.hasOwn(symbols,op),name+" unknown operation "+op)
      put(quote(symbols[op]))
    }
  }
}
const generated=lines.concat(last,"").join("\n")
const arm=new URL("compiler/arm64.jas",root)
const current=readFileSync(arm,"utf8")
const index=current.indexOf(mark)
if(index<0||current.indexOf(last,index)<0)throw Error("missing seed lowering region")
const next=current.slice(0,index)+generated+current.slice(current.indexOf(last,index)+last.length+1)
// A fixed table holds the symbols shared by all seed units. Fail
// before updating the generated file if it would exceed capacity.
// Match JAS token boundaries: a '#' inside a quoted token is output.
const seedUnits=["frontend","answers","relations","native","arm64","x64","elf-pe","wasm","macho"]
const labelLimit=4095 // maxLabels in compiler/assembler.jal and the 1 MiB J0 table
const seedNames=new Set()
for(const unit of seedUnits){
  const text=unit==="arm64"?next:readFileSync(new URL("compiler/"+unit+".jas",root),"utf8")
  for(const line of text.split("\n"))for(const word of line.split(/\s+/)){
    if(word.startsWith("#"))break
    if(/^[:&>@]/.test(word))seedNames.add(word.slice(1))
  }
}
assert(seedNames.size<=labelLimit,"JAS symbol capacity exceeded: "+seedNames.size+" / "+labelLimit)
if(process.argv[2]==="--write"){
  if(current!==next)writeFileSync(arm,next)
}else if(process.argv[2]&&process.argv[2]!=="--check"){
  throw Error("use --check or --write")
}else if(current!==next){
  throw Error("stale edit lowering. Run node tools/edit-lowering.mjs --write")
}
console.log("ok ",references.size,"seed functions generated from Jalium,",seedNames.size+"/"+labelLimit,"JAS symbols")
