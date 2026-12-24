// Fixed C ABI for the SDK driver. See compiler/self/81-interop.jal and
// tools/c-abi.mjs. The compiler reserves 8-byte slots for stop and
// platform I/O, then one SDK import after any Std bodies.
#ifdef __APPLE__
#define CSYM(name) _##name
#define LOCAL(name) Ljal_##name
#else
#define CSYM(name) name
#define LOCAL(name) .Ljal_##name
#ifndef _WIN32
.section .note.GNU-stack,"",@progbits
#endif
#endif
.text
.p2align 4
.globl CSYM(jal_enter)
CSYM(jal_enter):
#ifdef __aarch64__
#define SLOT(name) b LOCAL(name)
    stp x29, x30, [sp, #-16]!
    mov x29, sp
    stp x19, x20, [sp, #-16]!
    stp x21, x22, [sp, #-16]!
    stp x23, x24, [sp, #-16]!
    stp x25, x26, [sp, #-16]!
    stp x27, x28, [sp, #-16]!
    stp d8, d9, [sp, #-16]!
    stp d10, d11, [sp, #-16]!
    stp d12, d13, [sp, #-16]!
    stp d14, d15, [sp, #-16]!
    mov x19, x0
    mov x9, sp
    stur x9, [x19, #-8]
    movz w28, #LIMIT_LO
    movk w28, #LIMIT_HI, lsl #16
    bl LOCAL(main)
LOCAL(trap):
    ldur x9, [x19, #-8]
    mov sp, x9
    ldp d14, d15, [sp], #16
    ldp d12, d13, [sp], #16
    ldp d10, d11, [sp], #16
    ldp d8, d9, [sp], #16
    ldp x27, x28, [sp], #16
    ldp x25, x26, [sp], #16
    ldp x23, x24, [sp], #16
    ldp x21, x22, [sp], #16
    ldp x19, x20, [sp], #16
    ldp x29, x30, [sp], #16
    ret
LOCAL(import):
    mov w0, w3
    mov w1, w4
    mov w2, w5
    mov w3, w6
    b CSYM(sdk_call)
#elif defined(__x86_64__)
#define SLOT(name) .long LOCAL(name) - . - 4
    pushq %rbp
    pushq %rbx
#ifdef _WIN32
    pushq %rsi
    pushq %rdi
#endif
    pushq %r12
    pushq %r13
    pushq %r14
    pushq %r15
#ifdef _WIN32
    movq %rcx, %r15
#else
    movq %rdi, %r15
#endif
    movq %rsp, -8(%r15)
    call LOCAL(main)
    jmp LOCAL(restore)
LOCAL(trap):
#ifdef _WIN32
    movl %ecx, %eax
#else
    movl %edi, %eax
#endif
LOCAL(restore):
    movq -8(%r15), %rsp
    popq %r15
    popq %r14
    popq %r13
    popq %r12
#ifdef _WIN32
    popq %rdi
    popq %rsi
#endif
    popq %rbx
    popq %rbp
    ret
#ifdef _WIN32
    .seh_proc LOCAL(import)
#endif
LOCAL(import):
    pushq %rbp
#ifdef _WIN32
    .seh_pushreg %rbp
#endif
    movq %rsp, %rbp
#ifdef _WIN32
    .seh_setframe %rbp, 0
    .seh_endprologue
#endif
    andq $-16, %rsp
#ifdef _WIN32
    subq $32, %rsp
    movl 40(%rbp), %ecx
    movl 32(%rbp), %edx
    movl 24(%rbp), %r8d
    movl 16(%rbp), %r9d
#else
    movl 40(%rbp), %edi
    movl 32(%rbp), %esi
    movl 24(%rbp), %edx
    movl 16(%rbp), %ecx
#endif
    call CSYM(sdk_call)
    leave
    ret $32
#ifdef _WIN32
    .seh_endproc
#endif
#else
#error Unsupported SDK architecture
#endif
.p2align 4
// Darwin arm64 treats semicolons as comments. Keep padding on its own
// line and assert the actual offsets on every build.
LOCAL(start):
#ifdef _WIN32
    .macro os_slot fn
#ifdef __aarch64__
    b \fn
    nop
#else
    .byte 233
    .long \fn - . - 4
    .byte 144,144,144
#endif
    .endm
    os_slot GetStdHandle
    os_slot ReadFile
    os_slot WriteFile
    os_slot LOCAL(trap)
    os_slot GetLastError
.if . - LOCAL(start) != 40
#else
#ifdef __aarch64__
    SLOT(trap)
    nop
#else
    .byte 233
    SLOT(trap)
    .byte 144,144,144
#endif
.if . - LOCAL(start) != 8
#endif
.error "invalid SDK branch slots"
.endif
