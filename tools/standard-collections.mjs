// Emit ordinary, statically typed public functions for the supported payloads.
// Keep raw handles, layout tags and reference management inside Std.Memory.
export function collectionFunctions() {
  const functions = []
  const emit = (name, args, expr, alloc=false) => {
    functions.push(`    ${name}(${args})?${alloc ? "" : " noalloc"} = ${expr};`)
  }
  for (const [element,base] of [["",0],["Shared",8],["BigInt",16],["Decimal",24]]) {
    const value = element ? `value:Memory.${element}` : "value"
    const word = element ? "value.key" : "value"
    const result = expr => element ? `Memory.${element}(${expr})` : expr
    const owner = "data:Memory.Pack", view = "data:Memory.Lens"
    for (const [index,kind] of ["List","Stack","Queue","Dictionary","Set"].entries()) {
      const tag = index+1+base
      const type = element+kind
      const prefix = type[0].toLowerCase()+type.slice(1)
      const checked = `Memory._checkPack(Memory._base(data.key),${tag})?`
      const read = `Memory._checkPack(Memory._view(data)?,${tag})?`
      const end = "Memory._count(Memory._base(data.key))"
      emit(prefix,"n",`Memory._pack(${tag},0,n)?`,true)
      emit("fixed"+type,"n",`Memory._pack(${tag},1,n)?`,true)
      if (index<3) {
        const insert = (op, args, i) => {
          emit(prefix+op,args,`Memory._insertPack(data.key,${tag},${i},${word})?`,true)
          emit(prefix+op+"Within",args,`Memory._place(${checked},${i},0,${word})?`)
        }
        insert(["Append","Push","Enqueue"][index],owner+","+value,end)
        if (index===0) {
          insert("Insert",owner+",i,"+value,"i")
          emit(prefix+"At",view+",i",result(`Memory._item(data,${tag},i)?`))
          emit(prefix+"Set",owner+",i,"+value,`Memory._overwrite(${checked},i,${word})?`)
          emit(prefix+"RemoveAt",owner+",i",result(`Memory._erase(${checked},i)?`))
        } else if (index===1) {
          emit(prefix+"Peek",view,result(`Memory._top(data,${tag})?`))
          emit(prefix+"Pop",owner,result(`Memory._popPack(${checked})?`))
        } else {
          emit(prefix+"Front",view,result(`Memory._item(data,${tag},0)?`))
          emit(prefix+"Dequeue",owner,result(`Memory._erase(${checked},0)?`))
        }
      } else if (index===3) {
        for (const unique of [false,true]) {
          const op = prefix+(unique ? "Add" : "Put")
          emit(op,owner+",k,"+value,`Memory._putPack(data.key,${tag},k,${word},${unique})?`,true)
          emit(op+"Within",owner+",k,"+value,`Memory._putWithin(${checked},k,${word},${unique})?`)
        }
        emit(prefix+"Get",view+",k",result(`Memory._item(data,${tag},Memory._lookup(${read},k)?)?`))
        emit(prefix+"KeyAt",view+",i",`Memory._keyAt(${read},i)?`)
        emit(prefix+"Remove",owner+",k",result(`Memory._erase(${checked},Memory._lookup(${checked},k)?)?`))
      } else {
        emit(prefix+"Add",owner+","+value,`Memory._addPack(data.key,${tag},${word})?`,true)
        emit(prefix+"AddWithin",owner+","+value,`Memory._addWithin(${checked},${word})?`)
        emit(prefix+"Contains",view+","+value,`Memory._findKey(${read},${word})!=0`)
        emit(prefix+"At",view+",i",result(`Memory._item(data,${tag},i)?`))
        emit(prefix+"Discard",owner+","+value,`Memory._discardPack(${checked},${word})?`)
      }
    }
  }
  return "\n"+functions.join("\n")+"\n"
}
