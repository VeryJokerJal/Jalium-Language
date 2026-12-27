// Inspect UI Automation on the test application's own child HWNDs.
// Do not obtain a global focus element or simulate physical input.
#include <windows.h>
#include <uiautomation.h>
#include <wrl/client.h>
#include <cassert>
#include <cstdio>
#include <cstdlib>
#include <string>
using Microsoft::WRL::ComPtr;

static void emit(BSTR s){
    if(s){
        int n=WideCharToMultiByte(CP_UTF8,0,s,SysStringLen(s),nullptr,0,nullptr,nullptr);
        std::string t(n,0);
        WideCharToMultiByte(CP_UTF8,0,s,SysStringLen(s),t.data(),n,nullptr,nullptr);
        for(char c:t)putchar(c=='\t'||c=='\n'||c=='\r'?' ':c);
    }
    putchar('\t');
}
static void property(IUIAutomationElement* el,PROPERTYID id){
    VARIANT result{};
    assert(SUCCEEDED(el->GetCurrentPropertyValue(id,&result)));
    switch(result.vt){
    case VT_BSTR:emit(result.bstrVal);break;
    case VT_I4:printf("%ld\t",result.lVal);break;
    case VT_BOOL:printf("%d\t",result.boolVal!=0);break;
    case VT_R8:printf("%.14g\t",result.dblVal);break;
    default:putchar('\t');break;
    }
    VariantClear(&result);
}
int main(int argc,char** argv){
    assert(argc>=4&&SUCCEEDED(CoInitializeEx(nullptr,COINIT_MULTITHREADED)));
    ComPtr<IUIAutomation> client;
    assert(SUCCEEDED(CoCreateInstance(__uuidof(CUIAutomation),nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&client))));
    HWND owner=reinterpret_cast<HWND>(std::strtoull(argv[1],nullptr,10));
    wchar_t name[64]{};
    assert(GetClassNameW(owner,name,64)&&!wcscmp(name,L"JaliumUI"));
    for(int i=3;i<argc;++i){
        HWND h=GetDlgItem(owner,atoi(argv[i]));
        assert(h&&IsChild(owner,h));
        ComPtr<IUIAutomationElement> el;
        assert(SUCCEEDED(client->ElementFromHandle(h,&el)));
        std::string action=argv[2];
        if(action=="focus")assert(SUCCEEDED(el->SetFocus()));
        else if(action=="toggle"){
            ComPtr<IUIAutomationTogglePattern> p;
            assert(SUCCEEDED(el->GetCurrentPatternAs(UIA_TogglePatternId,IID_PPV_ARGS(&p)))&&p);
            assert(SUCCEEDED(p->Toggle()));
        }else if(action=="invoke"){
            ComPtr<IUIAutomationInvokePattern> p;
            assert(SUCCEEDED(el->GetCurrentPatternAs(UIA_InvokePatternId,IID_PPV_ARGS(&p)))&&p);
            assert(SUCCEEDED(p->Invoke()));
        }else assert(action=="read");
        printf("%d\t",GetDlgCtrlID(h));
        for(auto id:{UIA_ControlTypePropertyId,UIA_IsKeyboardFocusablePropertyId,UIA_IsEnabledPropertyId,
            UIA_NamePropertyId,UIA_ValueValuePropertyId,UIA_LegacyIAccessibleValuePropertyId,
            UIA_LegacyIAccessibleDescriptionPropertyId,UIA_ToggleToggleStatePropertyId,
            UIA_SelectionItemIsSelectedPropertyId,UIA_HasKeyboardFocusPropertyId})property(el.Get(),id);
        putchar('\n');
    }
    client.Reset();
    CoUninitialize();
}
