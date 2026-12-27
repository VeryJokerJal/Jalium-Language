// jalc owns the syntax, physical signature, JIR and native function bodies.
// The system C compiler handles its own ABI (including floating registers,
// narrow arguments, stack arguments and aggregates of Jalium words).
const scalar = new Map([
  [0,"void"], [1,"uint8_t"], [8,"uint8_t"], [16,"uint16_t"], [32,"uint32_t"], [64,"uint64_t"],
  [264,"int8_t"], [272,"int16_t"], [288,"int32_t"], [320,"int64_t"], [544,"float"], [576,"double"]
])

function check(ok) {
  if (!ok) throw Error("Invalid C ABI image. Rebuild bin/jalc with bootstrap/self --replace.")
}

export function readModule(bytes, target) {
  const u32 = i => bytes.readUInt32LE(i), u16 = i => bytes.readUInt16LE(i)
  check(bytes.length >= 32 && bytes.toString("latin1",0,4) === "JFF1")
  const size = u32(4), base = u32(8), length = u32(12), start = u32(16), main = u32(20)
  const windows = target.startsWith("windows-"), arm = target.endsWith("arm64")
  const mac = target.startsWith("macos-"), first = start + (windows ? 40 : 8)
  check(first <= bytes.length && (!length || base + length <= size))
  const functions = []
  let p = 28
  while (u32(p)) {
    const next = u32(p), at = u32(p+4), result = u16(p+8), kind = bytes[p+10], words = bytes[p+11]
    const nameAt = p + 12 + words*2
    const cpp = kind === 3
    check(next > nameAt && next <= start && at >= first && at < bytes.length && (kind <= 1 || cpp))
    const name = bytes.toString("latin1",nameAt,next)
    check(/^[a-zA-Z_]\w{0,126}$/.test(name) && scalar.has(result) && (kind!==1 || result))
    const args = []
    for (let i=0; i<words;) {
      const type = u16(p+12+i*2), view = type >= 1024
      const width = view || (type & 255) === 64 ? 2 : 1
      check(view ? type <= 1027 : type && scalar.has(type))
      check(width === 1 || (i+1 < words && type === u16(p+14+i*2)))
      args.push({i,type,view,edit:type >= 1026,unit:view && (type&1) ? 4 : 1})
      i += width
    }
    functions.push({at,name,kind:cpp?0:kind,cpp,words,result,args})
    p = next
  }
  check(p+4+length <= start)
  if (main) {
    check(main >= first && main < bytes.length)
    functions.push({at:main,name:"main",kind:2,words:0,result:32,args:[]})
  }
  functions.sort((a,b)=>a.at-b.at)
  return {bytes,size,base,text:bytes.subarray(p+4,p+4+length),first,limit:u32(24),
    main,functions,windows,mac,arm,cpp:functions.some(fn=>fn.cpp)}
}

const spelling = (fn,type) => fn.cpp && type===1 ? "bool" : scalar.get(type)
const mayFail = fn => fn.cpp || fn.args.some(a=>a.view && a.unit===4)

function parameters(fn) {
  return fn.args.map(({i,type,view,edit,unit})=>view
    ? `${edit?"":"const "}uint${unit*8}_t *a${i}, uint32_t n${i}`
    : `${spelling(fn,type)} a${i}`).join(", ") || "void"
}

function cppDeclaration(fn) {
  return `extern "C++" ${spelling(fn,fn.result)} ${fn.name}(${parameters(fn)});`
}

// A statically linked host can own an isolated arena per instance. Keep
// ordinary public exports, including all views, on the per-call ABI.
function exportParameters(fn,instance) {
  if (!instance || !fn.kind) return parameters(fn)
  check(fn.kind===1 && fn.args.every(a=>!a.view))
  return "uint8_t *arena"+(fn.words?", "+parameters(fn):"")
}

export function header(mod,{instance=false}={}) {
  const decls = mod.functions.filter(f=>f.kind!==2 && !f.cpp).map(f=>
    `${scalar.get(f.result)} ${f.name}(${exportParameters(f,instance)});`)
  if (mod.functions.some(f=>f.kind===1)) decls.push("uint32_t jal_last_status(void);")
  return `#pragma once
#include <stdint.h>
#ifdef __cplusplus
${mod.functions.filter(f=>f.cpp).map(cppDeclaration).join("\n")}
extern "C" {
#endif
${decls.join("\n")}
#ifdef __cplusplus
}
#endif
`
}

// Each export has a two-argument C entry (arena, words) returning a raw
// uint64_t. A private 16-byte prefix records the trap status and saved SP.
// Ordinary language calls retain their native ABI. No writable code pages.
function armBridge(mod, fn, label) {
  const {words:n,at,result,kind} = fn
  const lines = [], wide = (result&255) === 64
  if (kind) {
    lines.push((fn.scene?fn.scene:label("enter",at))+":", "stp x29, x30, [sp, #-16]!", "mov x29, sp")
    for (let r=19;r<=27;r+=2) lines.push(`stp x${r}, x${r+1}, [sp, #-16]!`)
    for (let r=8;r<=14;r+=2) lines.push(`stp d${r}, d${r+1}, [sp, #-16]!`)
    lines.push("mov x19, x0","mov x9, sp","stur x9, [x19, #-8]")
    if (fn.scene) lines.push("mov w28, w2", "adr x9, "+label("trap"), "stur x9, [x19, #-24]")
    else if (mod.limit) lines.push(`movz w28, #${mod.limit & 65535}`, `movk w28, #${mod.limit>>>16}, lsl #16`)
    for (let i=0;i<n;i++) {
      if (n<=6) lines.push(`ldr w${3+i}, [x1, #${i*4}]`)
      else lines.push(`ldr w9, [x1, #${i*4}]`,"str x9, [sp, #-16]!")
    }
    lines.push(fn.scene?"blr x1":"bl "+label("body",at))
    if (wide) lines.push("mov w0, w3","orr x0, x0, x4, lsl #32")
    lines.push("b "+label("restore"))
  } else {
    // W3..W8 carry up to six words. Longer argument lists are pushed
    // left to right, in 16-byte slots. Pass a packed copy to C.
    const space = (n*4+15)&~15
    lines.push(label("import",at)+":","stp x29, x30, [sp, #-16]!","mov x29, sp")
    if (space) lines.push(`sub sp, sp, #${space}`)
    for (let i=0;i<n;i++) {
      if (n>6) lines.push(`ldr w9, [x29, #${(n-i)*16}]`)
      lines.push(`str w${n>6?9:3+i}, [sp, #${i*4}]`)
    }
    lines.push("mov x0, x19","mov x1, sp","bl "+label("invoke",at))
    if (mayFail(fn)) {
      lines.push("ldur w9, [x19, #-16]", "cbz w9, 1f", "mov w0, w9", "b "+label("trap"), "1:")
    }
    if (wide) lines.push("mov w3, w0","lsr x4, x0, #32")
    lines.push("mov sp, x29","ldp x29, x30, [sp], #16")
    if (n>6) lines.push(`add sp, sp, #${n*16}`)
    lines.push("ret")
  }
  return lines
}

function xBridge(mod, fn, label) {
  const {words:n,at,result,kind} = fn
  const [base,args] = mod.windows ? ["%rcx","%rdx"] : ["%rdi","%rsi"]
  const lines = [], wide = (result&255) === 64
  if (kind) {
    lines.push((fn.scene?fn.scene:label("enter",at))+":","pushq %rbp","pushq %rbx","pushq %rsi","pushq %rdi",
      "pushq %r12","pushq %r13","pushq %r14","pushq %r15",`movq ${base}, %r15`,"movq %rsp, -8(%r15)")
    for (let i=0;i<n;i++) lines.push(`movl ${4*i}(${args}), %eax`,"pushq %rax")
    if (fn.scene) lines.push(`leaq ${label("trap")}(%rip), %rax`, "movq %rax, -24(%r15)", "call *"+args)
    else lines.push("call "+label("body",at))
    if (wide) lines.push("movl %eax, %eax","shlq $32, %rdx","orq %rdx, %rax")
    lines.push("jmp "+label("restore"))
  } else {
    // The Jalium stack can have either parity. Align it for C, including
    // the Windows home area, and let RET remove the incoming words.
    const home = mod.windows ? 32 : 0, space = home + ((n*4+15)&~15)
    lines.push(label("import",at)+":","pushq %rbp","movq %rsp, %rbp","andq $-16, %rsp")
    if (space) lines.push(`subq $${space}, %rsp`)
    for (let i=0;i<n;i++) {
      lines.push(`movl ${8*(n-i+1)}(%rbp), %eax`, `movl %eax, ${home+4*i}(%rsp)`)
    }
    lines.push(`movq %r15, ${base}`,`leaq ${home}(%rsp), ${args}`,"call "+label("invoke",at))
    if (mayFail(fn)) {
      const status = mod.windows ? "%ecx" : "%edi"
      lines.push(`movl -16(%r15), ${status}`, `testl ${status}, ${status}`, "jnz "+label("trap"))
    }
    if (wide) lines.push("movq %rax, %rdx","shrq $32, %rdx","movl %eax, %eax")
    lines.push("leave",n ? `ret $${8*n}` : "ret")
  }
  return lines
}

function assembly(mod, label, sceneEntry) {
  const {arm,windows,functions,bytes,first} = mod
  const lines = [".text",".p2align 4"]
  // All references inside the block are PC-relative. Keep each external
  // branch slot exactly eight bytes, independent of assembler relaxation.
  function branch(name) {
    if (arm) lines.push("b "+name,"nop")
    else lines.push(".byte 233",".long "+name+" - . - 4",".byte 144,144,144")
  }
  if (windows) {
    for (const name of ["GetStdHandle","ReadFile","WriteFile",label("trap"),"GetLastError"]) branch(name)
  } else branch(label("trap"))
  let pos = first
  function emit(end) {
    check(end >= pos && end <= bytes.length)
    while (pos < end) {
      const limit = Math.min(end,pos+128)
      lines.push(".byte "+bytes.subarray(pos,limit).join(","))
      pos = limit
    }
  }
  for (const fn of functions) {
    emit(fn.at)
    lines.push(label("body",fn.at)+":")
    if (!fn.kind) {
      branch(label("import",fn.at))
      pos += 8
    }
  }
  emit(bytes.length)
  lines.push(label("trap")+":")
  if (arm) {
    lines.push("stur w0, [x19, #-16]","ldur x9, [x19, #-8]","mov sp, x9","mov x0, #0",label("restore")+":")
    for (let r=14;r>=8;r-=2) lines.push(`ldp d${r}, d${r+1}, [sp], #16`)
    for (let r=27;r>=19;r-=2) lines.push(`ldp x${r}, x${r+1}, [sp], #16`)
    lines.push("ldp x29, x30, [sp], #16","ret")
  } else {
    lines.push(`movl ${windows?"%ecx":"%edi"}, -16(%r15)`,"movq -8(%r15), %rsp","xorl %eax, %eax",
      label("restore")+":","popq %r15","popq %r14","popq %r13","popq %r12","popq %rdi",
      "popq %rsi","popq %rbx","popq %rbp","ret")
  }
  for (const fn of functions) lines.push(...(arm ? armBridge : xBridge)(mod,fn,label))
  if (sceneEntry) {
    const fn={kind:2,scene:sceneEntry,words:0,result:32}
    lines.push(".p2align 4",".globl "+sceneEntry,...(arm?armBridge:xBridge)(mod,fn,label))
  }
  return `__asm__(${JSON.stringify(lines.join("\n")+"\n")});`
}

// memcpy preserves e.g. signed narrow values, NaN payloads and signed zero
// without aliasing a float as an integer. All six native targets are LE.
function importWrapper(fn, label, symbol) {
  const {at,args,result} = fn
  const inputs = [], before = [], after = [], lengths = []
  for (const {i,type,view,unit,edit} of args) {
    if (view) {
      const len = `(w[${i+1}]-w[${i}])`
      let ptr = `(base+w[${i}])`
      if (unit === 4) {
        // Jalium allows an unaligned word buffer after a byte buffer.
        // Realign it for C and copy back only an authorized edit.
        lengths.push(`((w[${i}]&3) ? ${len} : 0)`)
        before.push(`uint32_t *p${i} = (uint32_t *)(void *)((w[${i}]&3) ? scratch+used : ${ptr});
          if (w[${i}]&3) {
            __builtin_memcpy(p${i}, ${ptr}, ${len});
            used += ${len};
          }`)
        if (edit) after.push(`if (w[${i}]&3) __builtin_memcpy(${ptr}, p${i}, ${len});`)
        ptr = `p${i}`
      }
      inputs.push(ptr, `${len}/${unit}`)
    } else {
      before.push(`${spelling(fn,type)} a${i};
        __builtin_memcpy(&a${i}, w+${i}, sizeof(a${i}));`)
      inputs.push(`a${i}`)
    }
  }
  if (lengths.length) {
    before.unshift(`__SIZE_TYPE__ used = 0, amount = (__SIZE_TYPE__)0 + ${lengths.join(" + ")};
      uint8_t *scratch = amount ? (uint8_t *)calloc(1,amount) : base;
      if (!scratch) {
        uint32_t status = 12;
        __builtin_memcpy(base-16, &status, sizeof(status));
        return 0;
      }`)
    after.push("if (amount) free(scratch);")
  }
  const call = `${fn.cpp ? "::"+fn.name : "native_"+at}(${inputs.join(", ")})`
  let invoke = result ? `${spelling(fn,result)} value = ${call};
    ${result===1 ? "value = !!value;" : ""}
    __builtin_memcpy(&bits, &value, sizeof(value));` : call+";"
  // No C++ exception may unwind into a Jalium machine frame.
  if (fn.cpp) invoke = `try {
        ${invoke}
    } catch (...) {
        ${lengths.length ? "if (amount) free(scratch);" : ""}
        uint32_t status = 72;
        __builtin_memcpy(base-16, &status, sizeof(status));
        return 0;
    }`
  const declaration = fn.cpp ? cppDeclaration(fn)
    : `extern ${scalar.get(result)} native_${at}(${parameters(fn)}) __asm__("${symbol(fn.name)}");`
  return `${declaration}
static uint64_t invoke_${at}(uint8_t *, const uint32_t *) __asm__("${label("invoke",at)}") __attribute__((used,noinline));
static uint64_t invoke_${at}(uint8_t *base, const uint32_t *w) {
    uint64_t bits = 0;
    ${before.join("\n    ")}
    ${invoke}
    ${after.join("\n    ")}
    return bits;
}`
}

function exportWrapper(mod, fn, label, symbol, instance=false) {
  const {at,words,args,result,kind} = fn
  const main = kind === 2, ret = main ? "int" : scalar.get(result)
  const views = args.filter(a=>a.view), heap = views.length || mod.size > 2048
  const fail = n => main ? `return ${n};` : `{ jal_status = ${n}; return 0; }`
  const setup = [], before = [], after = []
  if (views.length) {
    setup.push(`uint64_t size = ${mod.size};`)
    for (const {i,unit,edit} of views) {
      setup.push(`if (!a${i} && n${i}) ${fail(22)}
        size = (size + ${unit-1}) & ~${unit-1}ULL;
        uint64_t length${i} = (uint64_t)n${i} * ${unit};
        w[${i}] = (uint32_t)size;
        size += length${i};
        if (size > ${67108864+mod.text.length}) ${fail(71)}
        w[${i+1}] = (uint32_t)size;`)
      for (const prev of views) {
        const j = prev.i
        if (j >= i) break
        if (edit || prev.edit) setup.push(`if (n${i} && n${j} &&
          ((__UINTPTR_TYPE__)a${i} - (__UINTPTR_TYPE__)a${j} < length${j} ||
           (__UINTPTR_TYPE__)a${j} - (__UINTPTR_TYPE__)a${i} < length${i})) ${fail(22)}`)
      }
      before.push(`if (n${i}) __builtin_memcpy(base+w[${i}], a${i}, length${i});`)
      if (edit) after.push(`if (!status && n${i}) __builtin_memcpy(a${i}, base+w[${i}], length${i});`)
    }
  }
  for (const {i,type,view} of args) {
    if (view) continue
    before.push(type===1 ? `w[${i}] = !!a${i};` : `__builtin_memcpy(w+${i}, &a${i}, sizeof(a${i}));`)
  }
  // Public calls own their arenas, including on reentry. A private host
  // serializes calls per instance and retains only the data after the header.
  const alloc = instance ? `if (!arena) ${fail(22)}\n    __builtin_memset(arena, 0, 16);` : heap
    ? `uint8_t *arena = (uint8_t *)calloc(1, 16 + ${views.length?"size":mod.size});
    if (!arena) ${fail(12)}`
    : `${mod.cpp?"alignas":"_Alignas"}(16) uint8_t arena[${16+mod.size}] = {0};`
  if (mod.text.length) before.unshift(`__builtin_memcpy(base+${mod.base}, jal_literals, ${mod.text.length});`)
  return `extern uint64_t enter_${at}(uint8_t *, const uint32_t *) __asm__("${label("enter",at)}");
${main ? "" : `PUBLIC ${ret} public_${at}(${exportParameters(fn,instance)}) __asm__("${symbol(fn.name)}");`}
${main ? "int main(void)" : `PUBLIC ${ret} public_${at}(${exportParameters(fn,instance)})`} {
    uint32_t w[${Math.max(1,words)}] = {0};
    ${setup.join("\n    ")}
    ${alloc}
    uint8_t *base = arena+16;
    ${before.join("\n    ")}
    uint64_t bits = enter_${at}(base, w);
    uint32_t status;
    __builtin_memcpy(&status, arena, sizeof(status));
    ${after.join("\n    ")}
    ${heap && !instance ? "free(arena);" : ""}
    ${main ? "if (status) return (int)status;" : "jal_status = status;"}
    ${ret} value;
    __builtin_memcpy(&value, &bits, sizeof(value));
    return value;
}`
}

export function adapter(mod,{instance=false,sceneEntry=false}={}) {
  if (instance) check(!mod.main)
  const label = (name,i="") => (mod.mac ? "L" : ".L")+"jal_"+name+i
  const symbol = name => (mod.mac ? "_" : "")+name
  const hasExports = mod.functions.some(f=>f.kind===1)
  const wrappers = mod.functions.filter(fn=>fn.kind!==2).map(fn=>
    fn.kind ? exportWrapper(mod,fn,label,symbol,instance) : importWrapper(fn,label,symbol))
  const main = mod.functions.find(fn=>fn.kind===2)
  return `// Generated from checked Jalium C ABI signatures.
#if !defined(${mod.arm?"__aarch64__":"__x86_64__"}) || !defined(${mod.windows?"_WIN32":mod.mac?"__APPLE__":"__linux__"}) || __SIZEOF_POINTER__ != 8 || __BYTE_ORDER__ != __ORDER_LITTLE_ENDIAN__
#error The C toolchain does not match the Jalium target
#endif
typedef __UINT8_TYPE__ uint8_t;
typedef __UINT16_TYPE__ uint16_t;
typedef __UINT32_TYPE__ uint32_t;
typedef __UINT64_TYPE__ uint64_t;
typedef __INT8_TYPE__ int8_t;
typedef __INT16_TYPE__ int16_t;
typedef __INT32_TYPE__ int32_t;
typedef __INT64_TYPE__ int64_t;
${mod.cpp ? 'extern "C" {' : ""}
extern void *calloc(__SIZE_TYPE__, __SIZE_TYPE__);
extern void free(void *);
#define PUBLIC ${instance ? "" : mod.windows ? "__declspec(dllexport)" : '__attribute__((visibility("default")))'}
${hasExports ? `static ${mod.cpp?"thread_local":"_Thread_local"} uint32_t jal_status;
PUBLIC uint32_t jal_last_status(void) { return jal_status; }` : ""}
${mod.text.length ? `static const uint8_t jal_literals[] = {${mod.text.join(",")}};` : ""}
${assembly(mod,label,sceneEntry&&symbol("jalEnterScene"))}
${wrappers.join("\n")}
${mod.cpp ? "}" : ""}
${main ? exportWrapper(mod,main,label,symbol) : ""}
`
}
