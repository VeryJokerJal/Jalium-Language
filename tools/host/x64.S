// Private ABI: edi scalar, esi..edx byte range, ecx operation.
// r15 guest base, r8 Windows socket IAT base. Align even on odd stack depth.
.intel_syntax noprefix
.text
#ifdef INIT
#ifdef MAC
 mov [r15-1040],rsi
 mov [r15-1032],rdx
#else
 mov rax,[rsp]
 lea rsi,[rsp+8]
 lea rdx,[rsp+16+rax*8]
 mov [r15-1040],rsi
 mov [r15-1032],rdx
#endif
#else
 cmp ecx,16
 jb sockets
 push rbp
 push rbx
 push r12
 push r13
 mov rbp,rsp
 and rsp,-16
 sub rsp,2176
 mov r12,r8
 sub edx,esi
 mov esi,esi
 add rsi,r15
 cmp ecx,26
 jae fileop
 cmp ecx,19
 je info
 cmp ecx,20
 je mono
 cmp ecx,21
 je wall
 cmp ecx,25
 je wait_event
 cmp ecx,22
 je wait_event
 ja vector
fileop:
 cmp ecx,30
 je publish
 lea rbx,[r15-1024]
 cmp ecx,16
 je open
 movzx eax,dil
 sub eax,192
 jb closed
 shl eax,4
 add rbx,rax
 cmp [rbx+8],edi
 jne closed
 mov rdi,[rbx]
 test rdi,rdi
 jz closed
 dec rdi
 cmp ecx,18
 je close
 cmp ecx,27
 je seekfile
 cmp ecx,28
 je flushfile
 cmp ecx,29
 je entries
 cmp ecx,31
 je filecontrol
#ifdef WIN
 mov r13d,ecx
 mov rcx,rdi
 mov r8d,edx
 mov rdx,rsi
 lea r9,[rsp+80]
 mov qword ptr [rsp+32],0
 cmp r13d,26
 je writefile
 call [r12-40]
 jmp transfer
writefile:
 call [r12-32]
transfer:
 test eax,eax
 jz error
 mov eax,[rsp+80]
 jmp done
#else
#ifdef MAC
 cmp ecx,26
 mov eax,0x2000003
 jne posix
 mov eax,0x2000004
#else
 xor eax,eax
 cmp ecx,26
 jne posix
 mov eax,1
#endif
 jmp posix
#endif
publish:
 cmp edi,2048
 ja invalid
 cmp edi,2
 jb invalid
 cmp edi,edx
 jae invalid
 mov edi,edi
 lea rax,[rsi+rdi]
#ifdef WIN
 test edi,1
 jnz invalid
 test edx,1
 jnz invalid
 cmp word ptr [rax-2],0
 jne invalid
 cmp word ptr [rsi+rdx-2],0
 jne invalid
 mov rcx,rsi
 mov rdx,rax
 mov r8d,1
 call [r12+728]
 test eax,eax
 jz error
 jmp success
#else
 cmp byte ptr [rax-1],0
 jne invalid
 cmp byte ptr [rsi+rdx-1],0
 jne invalid
 mov rdi,rsi
 mov rsi,rax
#ifdef MAC
 mov eax,0x2000080
#else
 mov eax,82
#endif
 jmp posix
#endif
// op 31. A checked 16-byte record holds either the command and argument
// or the current position and length. Keep both values full-width.
filecontrol:
 cmp edx,16
 jne invalid
 mov rbx,rdi
 mov r13,rsi
 mov eax,[rsi]
 test eax,eax
 jz fileinfo
 mov rdx,[rsi+8]
 test rdx,rdx
 js invalid
 cmp eax,2
 je seekwide
 cmp eax,1
 jne invalid
#ifdef WIN
 mov [rsp+80],rdx
 mov rcx,rbx
 mov edx,6
 lea r8,[rsp+80]
 mov r9d,8
 call [r12+736]
 test eax,eax
 jz error
 jmp success
#else
 mov rsi,rdx
#ifdef MAC
 mov eax,0x20000c9
#else
 mov eax,77
#endif
 jmp posix
#endif
fileinfo:
#ifdef WIN
 mov rcx,rbx
 mov edx,1
 lea r8,[rsp+80]
 mov r9d,24
 call [r12+720]
 test eax,eax
 jz error
 mov rcx,rbx
 xor edx,edx
 lea r8,[rsp+80]
 mov r9d,1
 call [r12+712]
 test eax,eax
 jz error
 mov rax,[rsp+80]
 mov rdx,[rsp+88]
#else
 // fstat followed by SEEK_CUR leaves the file cursor untouched.
 lea rsi,[rsp+80]
#ifdef MAC
 mov eax,0x2000153
 syscall
 jc error
 mov eax,0x20000c7
#else
 mov eax,5
 syscall
 test rax,rax
 js error
 mov eax,8
#endif
 mov rdi,rbx
 xor esi,esi
 mov edx,1
 syscall
#ifdef MAC
 jc error
 mov rdx,[rsp+176]
#else
 test rax,rax
 js error
 mov rdx,[rsp+128]
#endif
#endif
 mov [r13],rax
 mov [r13+8],rdx
 jmp success
seekfile:
 mov edx,edx
seekwide:
#ifdef WIN
 mov rcx,rdi
 xor r8d,r8d
 xor r9d,r9d
 call [r12+712]
 test eax,eax
 jz error
#else
 mov rsi,rdx
 xor edx,edx
#ifdef MAC
 mov eax,0x20000c7
 syscall
 jc error
#else
 mov eax,8
 syscall
 test rax,rax
 js error
#endif
#endif
success:
 xor eax,eax
 jmp done
flushfile:
#ifdef WIN
 mov rcx,rdi
 call [r12+704]
 test eax,eax
 jz error
 jmp success
#elif defined(MAC)
 mov eax,0x200005f
 jmp posix
#else
 mov eax,74
 jmp posix
#endif
entries:
#ifdef WIN
 // Windows requires an aligned FILE_ID_BOTH_DIR_INFO. A caller may
 // lend an unaligned byte slice. Stay inside it, then slide the page back.
 mov rbx,rsi
 lea r8,[rsi+7]
 and r8,-8
 mov r9d,r8d
 sub r9d,esi
 mov r13d,edx
 sub r13d,r9d
 jbe invalid
 mov [rsp+80],r8
 mov r9d,r13d
 mov rcx,rdi
 mov edx,10
 call [r12+720]
 test eax,eax
 jz direrror
 mov rsi,[rsp+80]
 cmp rsi,rbx
 je dirready
 mov rdi,rbx
 mov ecx,r13d
 rep movsb
dirready:
 mov eax,r13d
 jmp done
direrror:
 call [r12-16]
 cmp eax,18
 je success
 or eax,0x80000000
 jmp done
#elif defined(MAC)
 lea r10,[rsp+80]
 mov eax,0x2000158
 jmp posix
#else
 mov eax,217
 jmp posix
#endif
close:
 mov qword ptr [rbx],0
#ifdef WIN
 mov rcx,rdi
 call [r12+672]
 test eax,eax
 jz error
 xor eax,eax
 jmp done
#else
#ifdef MAC
 mov eax,0x2000006
#else
 mov eax,3
#endif
 jmp posix
#endif
open:
 test edx,edx
 jz invalid
 cmp edx,1023
 ja invalid
 mov r13d,192
find:
 cmp qword ptr [rbx],0
 jne skip
 mov eax,[rbx+8]
 and eax,-256
 add eax,256
 js skip
 or r13d,eax
 jmp path
skip:
 add rbx,16
 inc r13d
 cmp r13d,256
 jb find
 jmp full
path:
 mov [rsp+104],edi
 xor ecx,ecx
copy:
 mov al,[rsi+rcx]
 test al,al
 jz invalid
 mov [rsp+128+rcx],al
 inc ecx
 cmp ecx,edx
 jb copy
#ifdef WIN
 mov r9d,edx
 mov r8,rsi
 mov edx,8
 mov ecx,65001
 lea rax,[rsp+128]
 mov [rsp+32],rax
 mov qword ptr [rsp+40],1023
 call [r12+656]
 test eax,eax
 jz error
 lea rcx,[rsp+128]
 mov word ptr [rcx+rax*2],0
 mov edx,0x80000000
 mov r8d,7
 xor r9d,r9d
 mov qword ptr [rsp+32],3
 mov qword ptr [rsp+40],128
 mov qword ptr [rsp+48],0
 mov eax,[rsp+104]
 test eax,eax
 jz create
 cmp eax,3
 jne writable
 mov qword ptr [rsp+40],0x02000000
 jmp create
writable:
 mov edx,0xc0000000
 cmp eax,4
 je create
 mov [rsp+32],rax
create:
 call [r12+664]
 cmp rax,-1
 je error
#else
 mov byte ptr [rsp+128+rcx],0
 lea rdi,[rsp+128]
 xor esi,esi
 mov edx,384
 mov eax,[rsp+104]
 test eax,eax
 jz openflags
 mov esi,2
 cmp eax,4
 je openflags
 cmp eax,3
 jne saving
#ifdef MAC
 mov esi,0x100000
#else
 mov esi,0x10000
#endif
 jmp openflags
saving:
 cmp eax,1
#ifdef MAC
 mov esi,0xa02
 je openflags
 mov esi,0x602
#else
 mov esi,194
 je openflags
 mov esi,578
#endif
openflags:
#ifdef MAC
 mov eax,0x2000005
 syscall
 jc error
#else
 mov eax,2
 syscall
 test rax,rax
 js error
#endif
#endif
 inc rax
 mov [rbx],rax
 mov [rbx+8],r13d
 mov eax,r13d
 jmp done
info:
 mov eax,CAPS
 test edi,edi
 jz done
 mov eax,OS
 cmp edi,1
 je done
 mov eax,2
 jmp done
vector:
 mov r13,rsi
#ifdef WIN
 jmp unsupported
#else
 mov rsi,[r15-1040]
 cmp ecx,23
 jne env
 cmp qword ptr [rsi],0
 je ending
 add rsi,8
 jmp scan
env:
 mov rsi,[r15-1032]
scan:
 mov r8,[rsi]
 add rsi,8
 test r8,r8
 jz ending
 sub edi,1
 jnc scan
 xor eax,eax
count:
 cmp byte ptr [r8+rax],0
 je send
 cmp eax,edx
 jae full
 inc eax
 jmp count
send:
 mov ecx,eax
 mov rdi,r13
 mov rsi,r8
 rep movsb
 jmp done
#endif
wait_event:
 test edi,edi
 js invalid
#ifdef WIN
 mov r13d,edi
 cmp ecx,22
 mov rcx,-1
 je sleep
 mov ecx,-10
 call [r12-48]
 test rax,rax
 jz unsupported
 cmp rax,-1
 je error
 mov rcx,rax
sleep:
 mov edx,r13d
 call [r12+696]
 test eax,eax
 jz ready
 cmp eax,258
 jne error
 xor eax,eax
 jmp done
ready:
 mov eax,1
 jmp done
#else
 mov edx,edi
 mov dword ptr [rsp],0
 mov dword ptr [rsp+4],1
 mov rdi,rsp
 xor esi,esi
 cmp ecx,25
 jne delay
 inc esi
delay:
#ifdef MAC
 mov eax,0x20000e6
#else
 mov eax,7
#endif
 syscall
#ifdef MAC
 jc error
#else
 test rax,rax
 js error
#endif
 movzx ecx,byte ptr [rsp+6]
 and ecx,32
 jnz invalid
 jmp done
posix:
 syscall
#ifdef MAC
 jc error
#else
 test rax,rax
 js error
#endif
 jmp done
#endif
mono:
#ifdef WIN
 call [r12+680]
#elif defined(MAC)
 mov rdi,rsp
 mov eax,0x1000059
 syscall
 test eax,eax
 jnz unsupported
 xor edi,edi
 xor esi,esi
 lea rdx,[rsp+16]
 mov eax,0x2000074
 syscall
 jc error
 mov rax,[rsp+16]
 mov ecx,[rsp+4]
 test ecx,ecx
 jz unsupported
 xor edx,edx
 div rcx
 mov ecx,[rsp]
 imul rax,rcx
 xor edx,edx
 mov ecx,1000000
 div rcx
#else
 mov edi,1
 mov rsi,rsp
 mov eax,228
 syscall
 test rax,rax
 js error
 mov eax,[rsp+8]
 xor edx,edx
 mov ecx,1000000
 div ecx
 imul ecx,[rsp],1000
 add eax,ecx
#endif
 and eax,0x7fffffff
 jmp done
wall:
#ifdef WIN
 lea rcx,[rsp+80]
 call [r12+688]
 mov rax,[rsp+80]
 xor edx,edx
 mov ecx,10000000
 div rcx
 mov rcx,11644473600
 sub rax,rcx
#else
#ifdef MAC
 mov rdi,rsp
 xor esi,esi
 xor edx,edx
 mov eax,0x2000074
 syscall
 jc clockerror
#else
 xor edi,edi
 mov rsi,rsp
 mov eax,228
 syscall
 test rax,rax
 js clockerror
#endif
 mov rax,[rsp]
#endif
 mov ecx,0xffffff00
 cmp rax,rcx
 jb done
clockerror:
 mov eax,-7
 jmp done
error:
#ifdef WIN
 call [r12-16]
#elif !defined(MAC)
 neg eax
#endif
 or eax,0x80000000
 jmp done
unsupported:
 mov eax,-1
 jmp done
closed:
 mov eax,-3
 jmp done
ending:
 mov eax,-4
 jmp done
invalid:
 mov eax,-8
 jmp done
full:
 mov eax,-9
done:
 mov rsp,rbp
 pop r13
 pop r12
 pop rbx
 pop rbp
 ret
sockets:
#endif
