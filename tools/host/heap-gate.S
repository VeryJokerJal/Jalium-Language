// Four Jalium arguments, the optional IAT and the private state record.
// Keep the body contiguous and skip it entirely for unrelated operations.
.text
#ifdef __aarch64__
    cmp w3,#32
    b.lo skip_heap
    sub x5,x19,#1152
    sub w2,w2,w1
    add x1,x19,w1,uxtw
#else
.intel_syntax noprefix
    cmp ecx,32
    jb skip_heap
    push rbp
    mov rbp,rsp
    and rsp,-16
    lea r9,[r15-1152]
    sub edx,esi
    mov esi,esi
    add rsi,r15
    call heap_body
    mov rsp,rbp
    pop rbp
    ret
#endif
heap_body:
    .space BODY
skip_heap:
