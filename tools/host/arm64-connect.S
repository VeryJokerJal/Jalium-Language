// Optional TCP extension before the standard dispatcher. Never block in
// connect: the caller polls for writability and then consumes SO_ERROR.
.text
 cmp w3,#8
 b.lo normal
 cmp w3,#10
 b.hi normal
 sub sp,sp,#160
 stp x20,x21,[sp,#64]
 stp x22,x30,[sp,#80]
 mov x22,x4
 sub x20,x19,#4096
 cmp w3,#8
 b.eq start
 and w9,w0,#255
 sub w10,w9,#1
 cmp w10,#128
 b.hs error
 add x20,x20,x9,lsl #4
 ldr w10,[x20,#8]
 cmp w10,w0
 b.ne error
 ldr x0,[x20]
 cbz x0,error
 sub x0,x0,#1
 cmp w3,#10
 b.eq shutdown
 mov w9,#4
 str w9,[sp,#112]
 add x4,sp,#112
 add x3,sp,#116
#ifdef LINUX
 mov w1,#1
 mov w2,#4
 mov x8,#209
 svc #0
#else
 mov w1,#65535
 mov w2,#0x1007
#ifdef WIN
 ldr x16,[x22,#104]
 blr x16
#else
 mov x16,#118
 svc #0x80
#endif
#endif
 cbnz x0,error
 ldr w0,[sp,#116]
 cbnz w0,error
 b done
shutdown:
 mov w1,#1
#ifdef WIN
 ldr x16,[x22,#112]
 blr x16
#elif defined(MAC)
 mov x16,#134
 svc #0x80
#else
 mov x8,#210
 svc #0
#endif
 cbnz w0,error
 b done
start:
 lsr w9,w1,#16
 cbnz w9,error
 rev w0,w0
 rev16 w1,w1
#ifdef MAC
 mov w9,#0x210
#else
 mov w9,#2
#endif
 strh w9,[sp,#96]
 strh w1,[sp,#98]
 str w0,[sp,#100]
 str xzr,[sp,#104]
#ifdef WIN
 ldr w9,[x20]
 cbnz w9,started
 mov w0,#0x202
 add x1,x20,#2112
 ldr x16,[x22]
 blr x16
 cbnz w0,error
 mov w9,#1
 str w9,[x20]
started:
#endif
 mov w0,#2
 mov w1,#1
 mov w2,#0
#ifdef WIN
 ldr x16,[x22,#8]
 blr x16
 cmn x0,#1
 b.eq error
#elif defined(MAC)
 mov x16,#97
 svc #0x80
 b.cs error
#else
 mov x8,#198
 svc #0
 tbnz x0,#63,error
#endif
 mov x21,x0
#ifdef WIN
 mov w1,#0x667e
 movk w1,#0x8004,lsl #16
 mov w9,#1
 str w9,[sp,#112]
 add x2,sp,#112
 ldr x16,[x22,#16]
 blr x16
#elif defined(MAC)
 mov w1,#4
 mov w2,#4
 mov x16,#92
 svc #0x80
#else
 mov w1,#4
 mov w2,#2048
 mov x8,#25
 svc #0
#endif
 cbnz w0,discard
 mov x0,x21
 add x1,sp,#96
 mov w2,#16
#ifdef WIN
 ldr x16,[x22,#96]
 blr x16
 cbz w0,save
 ldr x16,[x22,#88]
 blr x16
 mov w9,#10035
 cmp w0,w9
#elif defined(MAC)
 mov x16,#98
 svc #0x80
 b.cc save
 cmp w0,#36
#else
 mov x8,#203
 svc #0
 cbz x0,save
 cmn x0,#115
#endif
 b.ne discard
save:
 mov w9,#1
scan:
 add x20,x20,#16
 ldr x10,[x20]
 cbnz x10,advance
 ldr w10,[x20,#8]
 cmn w10,#256
 b.hs advance
 add w10,w10,#256
 orr w0,w10,w9
 str w0,[x20,#8]
 add x21,x21,#1
 str x21,[x20]
 b done
advance:
 add w9,w9,#1
 cmp w9,#128
 b.ls scan
discard:
 mov x0,x21
#ifdef WIN
 ldr x16,[x22,#56]
 blr x16
#elif defined(MAC)
 mov x16,#6
 svc #0x80
#else
 mov x8,#57
 svc #0
#endif
error:
 mov w0,#-1
done:
 ldp x20,x21,[sp,#64]
 ldp x22,x30,[sp,#80]
 add sp,sp,#160
 ret
normal:
