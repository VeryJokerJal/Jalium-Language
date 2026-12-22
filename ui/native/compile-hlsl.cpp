// Toolchain maintenance only. Run inside ui/shaders with the Windows SDK
// compiler. The resulting Shader Model 5 bytecode is independent of CPU ISA.
#include <windows.h>
#include <d3dcompiler.h>
#include <wrl/client.h>
#include <cstdio>

using Microsoft::WRL::ComPtr;
static bool compile(const wchar_t* source,const char* entry,const char* profile,const char* out,UINT flags=0){
    ComPtr<ID3DBlob> code,messages;
    HRESULT result=D3DCompileFromFile(source,nullptr,nullptr,entry,profile,flags,0,&code,&messages);
    if(messages)fwrite(messages->GetBufferPointer(),1,messages->GetBufferSize(),stderr);
    if(FAILED(result)){
        fprintf(stderr,"%s: shader compilation failed (0x%08lx)\n",entry,static_cast<unsigned long>(result));
        return false;
    }
    FILE* file=fopen(out,"wb");
    if(!file){perror(out);return false;}
    size_t size=code->GetBufferSize();
    bool ok=fwrite(code->GetBufferPointer(),1,size,file)==size;
    if(fclose(file)||!ok){perror(out);return false;}
    printf("%s %zu bytes\n",out,size);
    return true;
}
int main(){
    return compile(L"bay.hlsl","vertexMain","vs_5_0","bay.vert.dxbc")&&
           compile(L"bay.hlsl","pixelMain","ps_5_0","bay.frag.dxbc")&&
           compile(L"materials.inc","materials","cs_5_0","materials.dxbc",D3DCOMPILE_ENABLE_STRICTNESS)?0:1;
}
