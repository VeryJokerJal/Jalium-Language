// See arm64-connect.S for the same private TCP ABI.
.intel_syntax noprefix
.text
 cmp ecx,8
 jb normal
 cmp ecx,10
 ja normal
 push rbp
 push rbx
 push r12
 push r13
 mov rbp,rsp
 and rsp,-16
 sub rsp,96
 mov r12,r8
 lea r13,[r15-4096]
 cmp ecx,8
 je start
 movzx eax,dil
 test eax,eax
 jz error
 cmp eax,128
 ja error
 shl eax,4
 add r13,rax
 cmp [r13+8],edi
 jne error
 mov rdi,[r13]
 test rdi,rdi
 jz error
 dec rdi
 cmp ecx,10
 je shutdown
 mov dword ptr [rsp+64],4
#ifdef WIN
 mov rcx,rdi
 mov edx,65535
 mov r8d,0x1007
 lea r9,[rsp+68]
 lea rax,[rsp+64]
 mov [rsp+32],rax
 call [r12+104]
#else
 lea r8,[rsp+64]
 lea r10,[rsp+68]
#ifdef MAC
 mov esi,65535
 mov edx,0x1007
 mov eax,0x2000076
#else
 mov esi,1
 mov edx,4
 mov eax,55
#endif
 syscall
#endif
 test eax,eax
 jnz error
 mov eax,[rsp+68]
 test eax,eax
 jnz error
 jmp done
shutdown:
#ifdef WIN
 mov rcx,rdi
 mov edx,1
 call [r12+112]
#else
 mov esi,1
#ifdef MAC
 mov eax,0x2000086
#else
 mov eax,48
#endif
 syscall
#endif
 test eax,eax
 jnz error
 jmp done
start:
 cmp esi,65535
 ja error
 bswap edi
 bswap esi
#ifdef MAC
 or esi,0x210
#else
 or esi,2
#endif
 mov [rsp+48],esi
 mov [rsp+52],edi
 xor eax,eax
 mov [rsp+56],rax
#ifdef WIN
 cmp [r13],eax
 jne started
 mov ecx,0x202
 lea rdx,[r13+2112]
 call [r12]
 test eax,eax
 jnz error
 mov dword ptr [r13],1
started:
 mov ecx,2
 mov edx,1
 xor r8d,r8d
 call [r12+8]
 cmp rax,-1
 je error
#else
 mov edi,2
 mov esi,1
 xor edx,edx
#ifdef MAC
 mov eax,0x2000061
 syscall
 jc error
#else
 mov eax,41
 syscall
 test eax,eax
 js error
#endif
#endif
 mov rbx,rax
#ifdef WIN
 mov rcx,rbx
 mov edx,0x8004667e
 mov dword ptr [rsp+64],1
 lea r8,[rsp+64]
 call [r12+16]
#else
 mov rdi,rbx
 mov esi,4
#ifdef MAC
 mov edx,4
 mov eax,0x200005c
#else
 mov edx,2048
 mov eax,72
#endif
 syscall
#endif
 test eax,eax
 jnz discard
#ifdef WIN
 mov rcx,rbx
 lea rdx,[rsp+48]
 mov r8d,16
 call [r12+96]
 test eax,eax
 jz save
 call [r12+88]
 cmp eax,10035
#else
 mov rdi,rbx
 lea rsi,[rsp+48]
 mov edx,16
#ifdef MAC
 mov eax,0x2000062
 syscall
 jnc save
 cmp eax,36
#else
 mov eax,42
 syscall
 test eax,eax
 jz save
 cmp eax,-115
#endif
#endif
 jne discard
save:
 mov r9d,1
scan:
 add r13,16
 cmp qword ptr [r13],0
 jne advance
 mov eax,[r13+8]
 cmp eax,0xffffff00
 jae advance
 add eax,256
 or eax,r9d
 mov [r13+8],eax
 inc rbx
 mov [r13],rbx
 jmp done
advance:
 add r9d,1
 cmp r9d,128
 jbe scan
discard:
#ifdef WIN
 mov rcx,rbx
 call [r12+56]
#else
 mov rdi,rbx
#ifdef MAC
 mov eax,0x2000006
#else
 mov eax,3
#endif
 syscall
#endif
error:
 mov eax,-1
done:
 mov rsp,rbp
 pop r13
 pop r12
 pop rbx
 pop rbp
 ret
normal:
