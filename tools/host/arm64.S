// Entry: w0 scalar, w1..w2 half-open byte offsets, w3 operation.
// x19 guest base, x4 Windows socket IAT base. No guest address escapes.
.text
#ifdef INIT
#ifdef MAC
 sub x9,x19,#1040
 stp x1,x2,[x9]
#else
 ldr x10,[sp]
 add x11,sp,#8
 add x12,x11,x10,lsl #3
 add x12,x12,#8
 sub x9,x19,#1040
 stp x11,x12,[x9]
#endif
#else
 cmp w3,#16
 b.lo sockets
 sub sp,sp,#2176
 stp x20,x21,[sp,#64]
 stp x22,x30,[sp,#80]
 mov x22,x4
 sub w2,w2,w1
 add x1,x19,w1,uxtw
 cmp w3,#26
 b.hs fileop
 cmp w3,#19
 b.eq info
 cmp w3,#20
 b.eq mono
 cmp w3,#21
 b.eq wall
 cmp w3,#25
 b.eq wait
 cmp w3,#22
 b.eq wait
 b.hi vector
fileop:
 cmp w3,#30
 b.eq publish
 sub x20,x19,#1024
 cmp w3,#16
 b.eq open
 and w9,w0,#255
 subs w9,w9,#192
 b.lo closed
 add x20,x20,x9,lsl #4
 ldr w10,[x20,#8]
 cmp w10,w0
 b.ne closed
 ldr x0,[x20]
 cbz x0,closed
 sub x0,x0,#1
 cmp w3,#18
 b.eq close
 cmp w3,#27
 b.eq seekfile
 cmp w3,#28
 b.eq flushfile
 cmp w3,#29
 b.eq entries
#ifdef WIN
 cmp w3,#26
 b.eq writefile
 ldur x16,[x22,#-40]
 b transfer
writefile:
 ldur x16,[x22,#-32]
transfer:
 add x3,sp,#112
 mov x4,#0
 blr x16
 cbz w0,error
 ldr w0,[sp,#112]
 b done
#else
#ifdef MAC
 mov x16,#3
 cmp w3,#26
 b.ne darwinio
 mov x16,#4
darwinio:
 svc #0x80
 b.cs error
#else
 mov x8,#63
 cmp w3,#26
 b.ne linuxio
 mov x8,#64
linuxio:
 svc #0
 tbnz x0,#63,error
#endif
 b done
#endif
// Two terminated names in one borrowed span, split at w0.
publish:
 cmp w0,#2048
 b.hi invalid
 cmp w0,#2
 b.lo invalid
 add w9,w0,#2
 cmp w2,w9
 b.lo invalid
 add x9,x1,w0,uxtw
 add x10,x1,w2,uxtw
#ifdef WIN
 tbnz w0,#0,invalid
 tbnz w2,#0,invalid
 ldurh w11,[x9,#-2]
 ldurh w12,[x10,#-2]
#else
 ldurb w11,[x9,#-1]
 ldurb w12,[x10,#-1]
#endif
 cbnz w11,invalid
 cbnz w12,invalid
#ifdef WIN
 mov x0,x1
 mov x1,x9
 mov w2,#1
 ldr x16,[x22,#728]
 blr x16
 cbz w0,error
#elif defined(MAC)
 mov x0,x1
 mov x1,x9
 mov x16,#128
 svc #0x80
 b.cs error
#else
 mov x0,#-100
 mov x2,#-100
 mov x3,x9
 mov x8,#38
 svc #0
 tbnz x0,#63,error
#endif
 b success
// op 27 passes the absolute position in w2, not a guest pointer.
seekfile:
 mov w1,w2
 mov x2,#0
#ifdef WIN
 mov x3,#0
 ldr x16,[x22,#712]
 blr x16
 cbz w0,error
 b success
#elif defined(MAC)
 mov x16,#199
 svc #0x80
 b.cs error
 b success
#else
 mov x8,#62
 svc #0
 tbnz x0,#63,error
 b success
#endif
flushfile:
#ifdef WIN
 ldr x16,[x22,#704]
 blr x16
 cbz w0,error
#elif defined(MAC)
 mov x16,#95
 svc #0x80
 b.cs error
#else
 mov x8,#82
 svc #0
 tbnz x0,#63,error
#endif
success:
 mov w0,#0
 b done
entries:
#ifdef WIN
 // FILE_ID_BOTH_DIR_INFO. The final record has NextEntryOffset = 0.
 mov w21,w2
 mov w3,w2
 mov x2,x1
 mov w1,#10
 ldr x16,[x22,#720]
 blr x16
 cbz w0,direrror
 mov w0,w21
 b done
direrror:
 ldur x16,[x22,#-16]
 blr x16
 cmp w0,#18
 b.eq success
 orr w0,w0,#0x80000000
#elif defined(MAC)
 add x3,sp,#112
 mov x16,#344
 svc #0x80
 b.cs error
#else
 mov x8,#61
 svc #0
 tbnz x0,#63,error
#endif
 b done
close:
 str xzr,[x20]
#ifdef WIN
 ldr x16,[x22,#672]
 blr x16
 cbz w0,error
 mov w0,#0
#elif defined(MAC)
 mov x16,#6
 svc #0x80
 b.cs error
#else
 mov x8,#57
 svc #0
 tbnz x0,#63,error
#endif
 b done
open:
 cbz w2,invalid
 cmp w2,#1023
 b.hi invalid
 mov w21,#192
find:
 ldr x9,[x20]
 cbnz x9,skip
 ldr w9,[x20,#8]
 lsr w10,w9,#8
 add w10,w10,#1
 tbnz w10,#23,skip
 orr w21,w21,w10,lsl #8
 b path
skip:
 add x20,x20,#16
 add w21,w21,#1
 cmp w21,#256
 b.lo find
 b full
path:
 str w0,[sp,#104]
 mov w9,#0
 add x10,sp,#128
copy:
 ldrb w11,[x1,x9]
 cbz w11,invalid
 strb w11,[x10,x9]
 add w9,w9,#1
 cmp w9,w2
 b.lo copy
#ifdef WIN
 mov x3,x2
 mov x2,x1
 mov w0,#65001
 mov w1,#8
 mov x4,x10
 mov w5,#1023
 ldr x16,[x22,#656]
 blr x16
 cbz w0,error
 add x9,sp,#128
 strh wzr,[x9,x0,lsl #1]
 mov x0,x9
 mov w1,#0x80000000
 mov w2,#7
 mov x3,#0
 mov w4,#3
 mov w5,#128
 mov x6,#0
 ldr w9,[sp,#104]
 cbz w9,create
 cmp w9,#3
 b.ne writable
 mov w5,#0x02000000
 b create
writable:
 mov w1,#0xc0000000
 cmp w9,#4
 b.eq create
 mov w4,w9
create:
 ldr x16,[x22,#664]
 blr x16
 cmn x0,#1
 b.eq error
#else
 strb wzr,[x10,x9]
 ldr w9,[sp,#104]
 mov w11,#0
 cbz w9,openflags
 mov w11,#2
 cmp w9,#4
 b.eq openflags
 cmp w9,#3
 b.ne saving
#ifdef MAC
 mov w11,#0x100000
#else
 mov w11,#0x4000
#endif
 b openflags
saving:
 cmp w9,#1
#ifdef MAC
 mov w11,#0xa02
 b.eq openflags
 mov w11,#0x602
#else
 mov w11,#194
 b.eq openflags
 mov w11,#578
#endif
openflags:
#ifdef MAC
 mov x0,x10
 mov x1,x11
 mov x2,#384
 mov x16,#5
 svc #0x80
 b.cs error
#else
 mov x0,#-100
 mov x1,x10
 mov x2,x11
 mov x3,#384
 mov x8,#56
 svc #0
 tbnz x0,#63,error
#endif
#endif
 add x0,x0,#1
 str x0,[x20]
 str w21,[x20,#8]
 mov w0,w21
 b done
info:
 cbz w0,caps
 cmp w0,#1
 mov w0,#1
 b.ne done
 mov w0,#OS
 b done
caps:
 mov w0,#CAPS
 b done
vector:
#ifdef WIN
 b unsupported
#else
 sub x9,x19,#1040
 cmp w3,#23
 b.ne env
 ldr x9,[x9]
 ldr x10,[x9],#8
 cbz x10,end
 b scan
env:
 ldr x9,[x9,#8]
scan:
 ldr x10,[x9],#8
 cbz x10,end
 cbz w0,length
 sub w0,w0,#1
 b scan
length:
 mov x0,#0
count:
 ldrb w9,[x10,x0]
 cbz w9,send
 cmp w0,w2
 b.hs full
 add x0,x0,#1
 b count
send:
 mov x11,x0
 cbz x11,done
back:
 sub x11,x11,#1
 ldrb w9,[x10,x11]
 strb w9,[x1,x11]
 cbnz x11,back
 b done
#endif
wait:
 tbnz w0,#31,invalid
#ifdef WIN
 mov w21,w0
 mov x0,#-1
 cmp w3,#22
 b.eq sleep
 mov w0,#-10
 ldur x16,[x22,#-48]
 blr x16
 cbz x0,unsupported
 cmn x0,#1
 b.eq error
sleep:
 mov w1,w21
 ldr x16,[x22,#696]
 blr x16
 cbz w0,ready
 cmp w0,#258
 b.ne error
 mov w0,#0
 b done
ready:
 mov w0,#1
#elif defined(MAC)
 mov w2,w0
 str xzr,[sp]
 mov w9,#1
 str w9,[sp,#4]
 mov x0,sp
 cmp w3,#25
 cset w1,eq
 mov x16,#230
 svc #0x80
 b.cs error
 ldrh w9,[sp,#6]
 tbnz w9,#5,invalid
#else
 mov w9,#1000
 udiv w10,w0,w9
 msub w11,w10,w9,w0
 mov w9,#1000
 mul w9,w9,w9
 mul w11,w11,w9
 stp x10,x11,[sp]
 cmp w3,#22
 b.eq delay
 add x0,sp,#16
 str xzr,[x0]
 mov w1,#1
 str w1,[x0,#4]
 mov x2,sp
 mov x3,#0
 mov x4,#8
 mov x8,#73
 svc #0
 tbnz x0,#63,error
 ldrh w9,[sp,#22]
 tbnz w9,#5,invalid
 b done
delay:
 mov x0,sp
 mov x1,#0
 mov x8,#101
 svc #0
 tbnz x0,#63,error
#endif
 b done
mono:
#ifdef WIN
 ldr x16,[x22,#680]
 blr x16
#elif defined(MAC)
 mov x0,sp
 mov x16,#-89
 svc #0x80
 cbnz w0,unsupported
 mov x0,#0
 mov x1,#0
 add x2,sp,#16
 mov x16,#116
 svc #0x80
 b.cs error
 ldp w9,w10,[sp]
 ldr x0,[sp,#16]
 cbz w10,unsupported
 udiv x0,x0,x10
 mul x0,x0,x9
 mov x9,#1000
 mul x9,x9,x9
 udiv x0,x0,x9
#else
 mov w0,#1
 mov x1,sp
 mov x8,#113
 svc #0
 tbnz x0,#63,error
 ldp x0,x1,[sp]
 mov x9,#1000
 mul x10,x9,x9
 udiv x1,x1,x10
 madd x0,x0,x9,x1
#endif
 and w0,w0,#0x7fffffff
 b done
wall:
#ifdef WIN
 add x0,sp,#112
 ldr x16,[x22,#688]
 blr x16
 ldr x0,[sp,#112]
 mov x9,#0x9680
 movk x9,#0x98,lsl #16
 udiv x0,x0,x9
 mov x9,#0x9100
 movk x9,#0xb610,lsl #16
 movk x9,#2,lsl #32
 sub x0,x0,x9
#else
#ifdef MAC
 mov x0,sp
 mov x1,#0
 mov x2,#0
 mov x16,#116
 svc #0x80
 b.cs clockerror
#else
 mov w0,#0
 mov x1,sp
 mov x8,#113
 svc #0
 tbnz x0,#63,clockerror
#endif
 ldr x0,[sp]
#endif
 mov w9,#0xffffff00
 cmp x0,x9
 b.lo done
clockerror:
 mov w0,#-7
 b done
error:
#ifdef WIN
 ldur x16,[x22,#-16]
 blr x16
#elif !defined(MAC)
 neg w0,w0
#endif
 orr w0,w0,#0x80000000
 b done
unsupported:
 mov w0,#-1
 b done
closed:
 mov w0,#-3
 b done
end:
 mov w0,#-4
 b done
invalid:
 mov w0,#-8
 b done
full:
 mov w0,#-9
done:
 ldp x20,x21,[sp,#64]
 ldp x22,x30,[sp,#80]
 add sp,sp,#2176
 ret
sockets:
#endif
