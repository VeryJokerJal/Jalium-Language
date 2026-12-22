#pragma once
#include "system-font.hpp"
// These sections are linked by ui-windows.mjs. The OS maps normal PE
// sections and resolves imports. No extracted executable or shader files.
struct LinkedApp {
    const ui::Byte* shaders[3]{};
    U sizes[3]{};
    void (*run)()=nullptr;
    bool open(){
        auto base=reinterpret_cast<const ui::Byte*>(GetModuleHandleW(nullptr));
        auto nt=reinterpret_cast<const IMAGE_NT_HEADERS*>(base+reinterpret_cast<const IMAGE_DOS_HEADER*>(base)->e_lfanew);
        auto s=IMAGE_FIRST_SECTION(nt);
        for(U i=0;i<nt->FileHeader.NumberOfSections;++i,++s){
            auto p=base+s->VirtualAddress;
            if(!memcmp(s->Name,".jaltext",8)){
                if(!(s->Characteristics&IMAGE_SCN_MEM_EXECUTE))return false;
                run=reinterpret_cast<void(*)()>(const_cast<ui::Byte*>(p));
            }else if(!memcmp(s->Name,".jalui\0",7)){
                U left=s->Misc.VirtualSize;
                if(left<16||memcmp(p,"JUI1",4))return false;
                memcpy(sizes,p+4,12);p+=16;left-=16;
                for(U j=0;j<3;j++){
                    U n=sizes[j];
                    if(!n&&j==2)break;
                    if(n<32||n>left||n>4*1024*1024||memcmp(p,"DXBC",4)||ui::word(p+24)!=n)return false;
                    shaders[j]=p;p+=n;left-=n;
                }
            }
        }
        return bool(run)==bool(shaders[0]);
    }
    std::vector<ui::Byte> shader(const wchar_t* name)const{
        U i=!wcscmp(name,L"bay.vert.dxbc")?0:!wcscmp(name,L"bay.frag.dxbc")?1:2;
        if(!sizes[i])return {};
        return {shaders[i],shaders[i]+sizes[i]};
    }
};
static LinkedApp linked;
