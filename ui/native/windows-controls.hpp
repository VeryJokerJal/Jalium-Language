// Child HWNDs provide the system edit context, clipboard, focus and UIA/MSAA.
#include <map>
struct Widget {
    HWND window{};
    HFONT font{};
    bool symbol=false;
    U role{},size{},dpi{},ink{},flags{},x{},y{},w{},h{};
    std::wstring label;
};
static std::map<U,Widget> widgets;
static bool syncing;
static std::wstring wide(const std::string& s){
    int n=MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,s.c_str(),-1,nullptr,0);
    if(!n)throw E_INVALIDARG;
    std::wstring result(n,0);
    MultiByteToWideChar(CP_UTF8,0,s.c_str(),-1,result.data(),n);
    result.resize(n-1);
    return result;
}
static std::string valueOf(HWND h){
    std::wstring w(GetWindowTextLengthW(h)+1,0);
    int len=GetWindowTextW(h,w.data(),int(w.size()));
    int n=WideCharToMultiByte(CP_UTF8,0,w.data(),len,nullptr,0,nullptr,nullptr);
    std::string result(n,0);
    WideCharToMultiByte(CP_UTF8,0,w.data(),len,result.data(),n,nullptr,nullptr);
    return result;
}
static void discard(Widget& item){
    if(item.window)DestroyWindow(item.window);
    if(item.font)DeleteObject(item.font);
    item={};
}
static const wchar_t* controlFace(){
    // Prefer the Windows Chinese UI family. Minimal Windows installations
    // may instead provide Noto CJK or only the system fallback chain.
    static auto face=[]{
        HDC dc=GetDC(nullptr);
        const wchar_t* selected=L"Segoe UI";
        for(auto name:{L"Microsoft YaHei UI",L"Microsoft YaHei",L"Noto Sans CJK SC",L"Noto Sans CJK JP",L"SimSun",L"WenQuanYi Zen Hei"}){
            auto font=CreateFontW(-16,0,0,0,FW_NORMAL,0,0,0,DEFAULT_CHARSET,0,0,0,0,name);
            if(!font)continue;
            auto old=SelectObject(dc,font);
            WORD glyph=0xffff;
            bool chinese=GetGlyphIndicesW(dc,L"光",1,&glyph,GGI_MARK_NONEXISTING_GLYPHS)==1&&glyph!=0xffff&&glyph!=0;
            SelectObject(dc,old);
            DeleteObject(font);
            if(chinese){selected=name;break;}
        }
        ReleaseDC(nullptr,dc);
        return selected;
    }();
    return face;
}
// One presentation plane. Native siblings behind it supply only input,
// clipboard, accessibility and IME. They cannot paint into this surface.
static int captionHeight(HWND);
static HWND plane;
struct Bitmap {
    HDC dc{};
    HBITMAP bitmap{};
    HGDIOBJ saved{};
    U* pixels{};
    U w{},h{};
    void reset(U width,U height){
        if(w==width&&h==height&&pixels)return;
        clear();w=width;h=height;
        BITMAPINFO bi{};
        bi.bmiHeader.biSize=sizeof(BITMAPINFOHEADER);
        bi.bmiHeader.biWidth=w;bi.bmiHeader.biHeight=-LONG(h);
        bi.bmiHeader.biPlanes=1;bi.bmiHeader.biBitCount=32;
        dc=CreateCompatibleDC(nullptr);
        bitmap=CreateDIBSection(dc,&bi,DIB_RGB_COLORS,(void**)&pixels,nullptr,0);
        if(!dc||!bitmap)throw E_OUTOFMEMORY;
        saved=SelectObject(dc,bitmap);
        SetBkMode(dc,TRANSPARENT);
    }
    void clear(){
        if(saved)SelectObject(dc,saved);
        if(bitmap)DeleteObject(bitmap);
        if(dc)DeleteDC(dc);
        dc=nullptr;bitmap=nullptr;saved=nullptr;pixels=nullptr;
    }
    ~Bitmap(){clear();}
};
static Bitmap page;
static void systemGlyphs(){
    Bitmap cell;cell.reset(32,32);
    auto font=CreateFontW(-26,0,0,0,FW_MEDIUM,0,0,0,DEFAULT_CHARSET,0,0,ANTIALIASED_QUALITY,0,controlFace());
    auto old=SelectObject(cell.dc,font);
    SetTextColor(cell.dc,RGB(255,255,255));SetTextAlign(cell.dc,TA_BASELINE);
    ui::systemFont(scene,[&](char16_t c,ui::Byte* out){
        wchar_t ch=c;SIZE size{};
        GetTextExtentPoint32W(cell.dc,&ch,1,&size);
        PatBlt(cell.dc,0,0,32,32,BLACKNESS);
        TextOutW(cell.dc,3,25,&ch,1);GdiFlush();
        for(int y=0;y<32;y++)for(int x=0;x<32;x++)out[512*y+x]=cell.pixels[32*y+x]&255;
        return size.cx;
    });
    SelectObject(cell.dc,old);DeleteObject(font);
}
static COLORREF rgb(U ink){return RGB(ink>>16&255,ink>>8&255,ink&255);}
static void rounded(HDC dc,RECT box,int r,COLORREF color,int stroke=0){
    auto brush=stroke?GetStockObject(NULL_BRUSH):CreateSolidBrush(color);
    auto pen=stroke?CreatePen(PS_SOLID,stroke,color):GetStockObject(NULL_PEN);
    auto a=SelectObject(dc,brush),b=SelectObject(dc,pen);
    RoundRect(dc,box.left,box.top,box.right,box.bottom,r,r);
    SelectObject(dc,a);SelectObject(dc,b);
    DeleteObject(stroke?pen:brush);
}
static void paintControl(const Widget& item){
    HWND h=item.window;
    if(!h||item.flags&64||!item.w||!item.h||item.x>=page.w||item.y>=page.h)return;
    HDC dc=page.dc;
    auto px=[&](int n){return MulDiv(n,item.dpi,96);};
    int saved=SaveDC(dc),w=item.w,height=item.h;
    SetViewportOrgEx(dc,item.x,item.y,nullptr);
    IntersectClipRect(dc,0,0,w,height);
    SelectObject(dc,item.font);
    bool focused=GetFocus()==h,edit=item.role==5;
    U ink=item.ink;
    if(item.flags&1){
        auto bg=gpu->backdrop[std::min(item.y+item.h/2,page.h-1)*page.w+std::min(item.x+item.w/2,page.w-1)];
        ink=((ink>>1)&0x7f7f7f)+((bg>>1)&0x7f7f7f);
    }
    SetTextColor(dc,rgb(ink));
    RECT box{0,0,w,height};
    if(item.role==4){
        int d=px(26),right=w-px(2),left=right-px(44),top=(height-d)/2,gap=px(3);
        bool on=item.flags&2;
        rounded(dc,{left,top,right,top+d},d,on?RGB(20,91,96):RGB(104,119,128));
        int x=on?right-d+gap:left+gap;
        rounded(dc,{x,top+gap,x+d-2*gap,top+d-gap},d,RGB(255,255,255));
        box.right=std::max(0,left-px(6));
    }
    if(edit){
        auto text=wide(valueOf(h));
        TEXTMETRICW tm{};GetTextMetricsW(dc,&tm);
        int y=(height-tm.tmHeight)/2;
        DWORD first=0,last=0;
        SendMessageW(h,EM_GETSEL,(WPARAM)&first,(LPARAM)&last);
        auto offset=[&](int index){
            SIZE s{};GetTextExtentPoint32W(dc,text.c_str(),std::clamp(index,0,int(text.size())),&s);
            return s.cx;
        };
        int pad=px(10),x=pad-offset(int(SendMessageW(h,EM_GETFIRSTVISIBLELINE,0,0)));
        int clip=SaveDC(dc);
        IntersectClipRect(dc,pad,0,w-pad,height);
        TextOutW(dc,x,y,text.c_str(),int(text.size()));
        if(focused){
            RECT sel{x+offset(first),y,x+offset(last),y+tm.tmHeight};
            if(first!=last){
                SetBkColor(dc,GetSysColor(COLOR_HIGHLIGHT));
                SetTextColor(dc,GetSysColor(COLOR_HIGHLIGHTTEXT));
                ExtTextOutW(dc,x,y,ETO_OPAQUE|ETO_CLIPPED,&sel,text.c_str(),int(text.size()),nullptr);
            }else{
                sel.right+=std::max(1,px(1));
                auto b=CreateSolidBrush(rgb(ink));FillRect(dc,&sel,b);DeleteObject(b);
            }
        }
        RestoreDC(dc,clip);
    }else{
        if(SendMessageW(h,BM_GETSTATE,0,0)&BST_PUSHED)OffsetRect(&box,0,px(1));
        DrawTextW(dc,item.label.c_str(),-1,&box,DT_SINGLELINE|DT_VCENTER|DT_END_ELLIPSIS|DT_NOPREFIX|
            (item.flags&8?DT_CENTER:DT_LEFT));
    }
    if(focused){
        int stroke=px(2);
        for(int i=0;i<2;++i){
            int inset=i*stroke+stroke/2;
            rounded(dc,{inset,inset,w-inset,height-inset},px(20),i?RGB(0,93,152):RGB(255,255,255),stroke);
        }
    }
    RestoreDC(dc,saved);
}
static LRESULT CALLBACK planeProc(HWND hwnd,UINT msg,WPARAM key,LPARAM l){
    if(msg==WM_NCHITTEST)return HTTRANSPARENT;
    if(msg==WM_ERASEBKGND)return 1;
    if(msg!=WM_PAINT)return DefWindowProcW(hwnd,msg,key,l);
    PAINTSTRUCT p;HDC dc=BeginPaint(hwnd,&p);
    if(gpu&&!gpu->chain&&page.pixels&&gpu->backdrop.size()==size_t(page.w)*page.h){
        GdiFlush();
        memcpy(page.pixels,gpu->backdrop.data(),gpu->backdrop.size()*4);
        for(auto& c:scene.controls){
            auto it=widgets.find(c.id);
            if(it!=widgets.end())paintControl(it->second);
        }
        BitBlt(dc,0,0,page.w,page.h,page.dc,0,0,SRCCOPY);
    }
    EndPaint(hwnd,&p);
    return 0;
}
static void placePlane(HWND hwnd,int width,int height){
    if(!plane){
        plane=CreateWindowExW(0,L"JaliumSurface",L"",WS_CHILD,0,0,0,0,hwnd,nullptr,GetModuleHandleW(nullptr),nullptr);
        if(!plane)throw E_FAIL;
    }
    SetWindowPos(plane,HWND_TOP,0,captionHeight(hwnd),width,height,SWP_NOACTIVATE|SWP_SHOWWINDOW);
}
static void composite(){
    if(gpu->chain)return;
    page.reset(gpu->width,gpu->height);
    RedrawWindow(plane,nullptr,nullptr,RDW_INVALIDATE|RDW_UPDATENOW);
}
static LRESULT CALLBACK inputProc(HWND h,UINT msg,WPARAM key,LPARAM l){
    auto original=reinterpret_cast<WNDPROC>(GetWindowLongPtrW(h,GWLP_USERDATA));
    if(msg==WM_PAINT){ValidateRect(h,nullptr);return 0;}
    if(msg==WM_ERASEBKGND)return 1;
    if(msg==WM_CHAR){
        auto it=widgets.find(GetDlgCtrlID(h));
        if(it!=widgets.end()){
            if(it->second.role==5&&key==1){SendMessageW(h,EM_SETSEL,0,-1);return 0;}
            if(it->second.role!=5&&key==VK_RETURN){
                if(!(l&(1<<30)))SendMessageW(h,BM_CLICK,0,0);
                return 0;
            }
        }
    }
    auto result=CallWindowProcW(original,h,msg,key,l);
    if(plane&&!syncing)switch(msg){
        case WM_SETFOCUS:case WM_KILLFOCUS:case WM_KEYUP:case WM_KEYDOWN:
        case WM_LBUTTONDOWN:case WM_LBUTTONUP:case WM_CHAR:case EM_SETSEL:
        case WM_IME_COMPOSITION:case WM_IME_ENDCOMPOSITION:case BM_SETSTATE:
            InvalidateRect(plane,nullptr,FALSE);break;
        case WM_MOUSEMOVE:if(key&MK_LBUTTON)InvalidateRect(plane,nullptr,FALSE);break;
    }
    return result;
}
static void syncWidgets(HWND parent,U dpi){
    syncing=true;
    for(auto it=widgets.begin();it!=widgets.end();){
        bool live=false;
        for(auto& n:scene.controls)if(n.id==it->first&&n.role==it->second.role){live=true;break;}
        if(live){++it;continue;}
        discard(it->second);it=widgets.erase(it);
    }
    for(auto& n:scene.controls){
        if(n.role==1||n.role==13||n.role==8){
            if(!n.parent&&valueOf(parent)!=n.name)SetWindowTextW(parent,wide(n.name).c_str());
            continue;
        }
        auto& item=widgets[n.id];
        bool edit=n.role==5;
        auto scale=[dpi](U v){return MulDiv(v,dpi,96);};
        if(!item.window){
            DWORD style=WS_CHILD|WS_VISIBLE|WS_CLIPSIBLINGS;
            if(n.interactive())style|=WS_TABSTOP;
            if(edit)style|=ES_AUTOHSCROLL;
            else if(n.interactive())style|=n.role==4?BS_AUTOCHECKBOX:BS_PUSHBUTTON;
            else style|=SS_LEFT;
            item.window=CreateWindowExW(0,edit?L"EDIT":n.interactive()?L"BUTTON":L"STATIC",
                L"",style,0,0,0,0,parent,(HMENU)(uintptr_t)n.id,GetModuleHandleW(nullptr),nullptr);
            if(!item.window)throw E_FAIL;
            item.role=n.role;
            auto proc=GetWindowLongPtrW(item.window,GWLP_WNDPROC);
            SetWindowLongPtrW(item.window,GWLP_USERDATA,proc);
            SetWindowLongPtrW(item.window,GWLP_WNDPROC,(LONG_PTR)inputProc);
            if(edit)SendMessageW(item.window,EM_SETLIMITTEXT,4096,0);
        }
        HWND h=item.window;
        const auto label=wide(n.name);
        bool symbol=!edit&&label.size()==1&&label[0]>=0x2000&&label[0]<0x2e80;
        if(item.size!=n.size||item.dpi!=dpi||item.symbol!=symbol||((item.flags^n.flags)&48)){
            HFONT font=CreateFontW(-scale(n.size),0,0,0,(n.flags&16)?FW_SEMIBOLD:FW_NORMAL,
                n.role==2&&(n.flags&32),FALSE,FALSE,DEFAULT_CHARSET,0,0,CLEARTYPE_QUALITY,0,symbol?L"Segoe UI Symbol":controlFace());
            item.symbol=symbol;
            SendMessageW(h,WM_SETFONT,(WPARAM)font,FALSE);
            if(edit)SendMessageW(h,EM_SETMARGINS,EC_LEFTMARGIN|EC_RIGHTMARGIN,MAKELPARAM(scale(10),scale(10)));
            if(item.font)DeleteObject(item.font);
            item.size=n.size;item.dpi=dpi;item.font=font;
        }
        item.ink=n.ink;item.flags=n.flags;
        U x=scale(n.x),y=scale(n.y),width=scale(n.w),height=scale(n.h);
        item.label=label;
        if(item.x!=x||item.y!=y||item.w!=width||item.h!=height){
            item.x=x;item.y=y;item.w=width;item.h=height;
            SetWindowPos(h,nullptr,x,y+captionHeight(parent),width,height,SWP_NOZORDER|SWP_NOACTIVATE);
        }
        if(bool(IsWindowVisible(h))==bool(n.flags&64))ShowWindow(h,n.flags&64?SW_HIDE:SW_SHOWNA);
        if(bool(IsWindowEnabled(h))!=n.enabled())EnableWindow(h,n.enabled());
        auto text=edit?n.value:n.role==3&&!n.value.empty()?n.value:n.name;
        if(valueOf(h)!=text)SetWindowTextW(h,wide(text).c_str());
        if(n.role==4)SendMessageW(h,BM_SETCHECK,n.selected()?BST_CHECKED:BST_UNCHECKED,0);
        if((n.flags&4)&&GetFocus()!=h)SetFocus(h);
    }
    syncing=false;
}
