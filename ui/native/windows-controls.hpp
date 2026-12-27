// Child HWNDs provide the system edit context, clipboard, focus and UIA/MSAA.
#include <map>
#include "control-region.hpp"
static std::wstring wide(const std::string&);
#include "windows-accessibility.hpp"
struct Widget {
    HWND window{};
    HFONT font{};
    U role{},size{},dpi{},flags{},x{},y{},w{},h{};
    std::string accessibleText;
    accessibleUi::Annotations annotations;
    bool dragHandle=false,gridEdit=false,gridPicker=false,composing=false,firstClick=false,redoReady=false;
    bool editor() const {return dragHandle&&(flags&176)==176;}
    U highSurrogate=0;
    U margins=0;
    bool fieldReadOnly=false,fieldMono=false,fieldClipped=false,tabStop=false;
    RECT fieldClip{};
    bool outsideClip(LPARAM point)const{
        if(!fieldClipped)return false;
        POINT p{GET_X_LPARAM(point),GET_Y_LPARAM(point)};
        ScreenToClient(window,&p);
        return !PtInRect(&fieldClip,p);
    }
    UINT64 used=0;
};
// Keep recently used native providers by semantic identity. Parked HWNDs
// have no dialog ID, no visibility and no participation in tab traversal.
using WidgetKey=std::pair<U,U>;
struct WidgetSet {
    std::map<U,Widget> active;
    std::map<WidgetKey,Widget> parked;
    UINT64 generation=0;
    bool syncing=false;
    HWND pendingFocus{};
    // IDs only. A subsequent scene replaces the list before it can park,
    // destroy or reuse a provider.
    struct Placement {U id,x,y,w,h;};
    std::vector<Placement> placements;
    bool movedDuringCapture=false,labelsPending=false;
    FrameTrace::Time settleAfter{},animationDeadline{};
};
static WidgetSet primaryWidgets;
static auto& widgets=primaryWidgets.active;
static auto& parked=primaryWidgets.parked;
static auto& syncing=primaryWidgets.syncing;
static auto& pendingFocus=primaryWidgets.pendingFocus;
// A scene can expose 512 controls. Keep one full page available when a
// dense view is temporarily replaced by a much smaller one.
static constexpr size_t maxParked=512;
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
// Controls may send nested focus and click notifications. Only an HWND
// still on this thread's callback stack needs deferred destruction.
struct ActiveControl {
    HWND window;
    ActiveControl* previous;
    static inline ActiveControl* top=nullptr;
    explicit ActiveControl(HWND h):window(h),previous(top){top=this;}
    ~ActiveControl(){top=previous;}
    static bool contains(HWND h){
        for(auto* a=top;a;a=a->previous)if(a->window==h)return true;
        return false;
    }
};
static void discard(Widget& item){
    if(item.window){
        // A synchronous BN_CLICKED or EN_CHANGE can replace its own page.
        // Detach from lookup and focus now. Let the system control finish
        // its current message before destroying the HWND on the UI thread.
        HWND h=item.window;
        item.annotations.clear(h);
        if(hotControl==h)hotControl=nullptr;
        if(ActiveControl::contains(h)){
            SetWindowLongPtrW(h,GWLP_ID,0);
            ShowWindow(h,SW_HIDE);
            SendMessageW(h,WM_SETFONT,0,FALSE);
            if(!PostMessageW(h,WM_CLOSE,0,0))throw E_FAIL;
        }else DestroyWindow(h);
    }
    if(item.font)DeleteObject(item.font);
    item={};
}
static const wchar_t* controlFace(){
    // Prefer the Windows Chinese UI family. Minimal Windows installations
    // may instead provide Noto CJK or only the system fallback chain.
    static auto face=[]{
        auto writer=textFactory();
        ComPtr<IDWriteFontCollection> fonts;
        check(writer->GetSystemFontCollection(&fonts));
        for(auto name:{L"Microsoft YaHei UI",L"Microsoft YaHei",L"Noto Sans CJK SC",L"Noto Sans CJK JP",L"SimSun",L"WenQuanYi Zen Hei"}){
            UINT32 index=0;BOOL found=FALSE;
            if(SUCCEEDED(fonts->FindFamilyName(name,&index,&found))&&found)return name;
        }
        return L"Segoe UI";
    }();
    return face;
}
// One presentation plane. Native siblings behind it supply only input,
// clipboard, accessibility and IME. They cannot paint into this surface.
static HWND plane,hudPlane;
// The fixed JUI1 repertoire is used by both the material compute shader and
// draw.text. Populate its 32px cells with the same DirectWrite rasterizer.
static void systemGlyphs(){
    TextRenderer text;
    ComPtr<IDWriteTextFormat> font;
    check(text.writer->CreateTextFormat(controlFace(),nullptr,DWRITE_FONT_WEIGHT_MEDIUM,
        DWRITE_FONT_STYLE_NORMAL,DWRITE_FONT_STRETCH_NORMAL,26,L"zh-CN",&font));
    text.clip={0,0,32,32};
    ui::systemFont(scene,[&](char16_t c,ui::Byte* out){
        wchar_t ch=c;
        ComPtr<IDWriteTextLayout> line;
        check(text.writer->CreateTextLayout(&ch,1,font.Get(),64,64,&line));
        DWRITE_LINE_METRICS metrics{};U count=0;
        check(line->GetLineMetrics(&metrics,1,&count));
        text.atlas.begin();
        check(line->Draw(nullptr,&text,3,25-metrics.baseline));
        for(const auto& q:text.atlas.quads){
            for(int y=int(q.visible.t);y<q.visible.b;y++)for(int x=int(q.visible.l);x<q.visible.r;x++){
                auto alpha=text.atlas.sample(q,x,y);
                out[512*y+x]=std::max(out[512*y+x],alpha);
            }
        }
        DWRITE_TEXT_METRICS extents{};
        check(line->GetMetrics(&extents));
        return extents.widthIncludingTrailingWhitespace;
    });
}
constexpr UINT placeProviders=WM_APP+29;
enum PlacementReason : WPARAM { idlePlacement, pointerPlacement, focusPlacement, contextPlacement };
static LRESULT CALLBACK planeProc(HWND hwnd,UINT msg,WPARAM key,LPARAM l){
    if(msg==WM_NCHITTEST){
        // The surface is first in Z order. Bring the old and new hits
        // current before Windows continues down to the native control.
        if(!syncing&&!primaryWidgets.placements.empty())
            SendMessageW(GetParent(hwnd),placeProviders,pointerPlacement,l);
        return HTTRANSPARENT;
    }
    if(msg==WM_ERASEBKGND)return 1;
    if(msg!=WM_PAINT)return DefWindowProcW(hwnd,msg,key,l);
    PAINTSTRUCT p;BeginPaint(hwnd,&p);
    EndPaint(hwnd,&p);
    return 0;
}
static void placePlane(HWND hwnd,int width,int height){
    if(!plane){
        plane=CreateWindowExW(0,L"JaliumSurface",L"",WS_CHILD,0,0,0,0,hwnd,nullptr,GetModuleHandleW(nullptr),nullptr);
        if(!plane)throw E_FAIL;
    }
    RECT old{};GetClientRect(plane,&old);
    // With an unscaled flip chain the parent client clips the presentation
    // at the current viewport edge. Grow the covering child in
    // blocks rather than sending another window resize per mouse sample.
    if(sizing&&renderer&&renderer->graphics.fixedPixels){
        width=std::max(int(old.right),(width+511)&~511);
        height=std::max(int(old.bottom),(height+255)&~255);
    }
    auto first=GetTopWindow(hwnd);
    bool onTop=first==plane||(hudPlane&&first==hudPlane&&GetWindow(first,GW_HWNDNEXT)==plane);
    if(old.right!=width||old.bottom!=height||!onTop){
        // The opaque swap chain covers this child. Avoid repeating show,
        // move and z-order notifications at every intermediate size.
        UINT flags=SWP_NOMOVE|SWP_NOACTIVATE|SWP_NOREDRAW;
        if(onTop)flags|=SWP_NOZORDER;
        if(!(GetWindowLongPtrW(plane,GWL_STYLE)&WS_VISIBLE))flags|=SWP_SHOWWINDOW;
        if(!SetWindowPos(plane,hudPlane?hudPlane:HWND_TOP,0,0,width,height,flags))throw E_FAIL;
    }
}
constexpr UINT refreshOverlay=WM_APP+15;
constexpr UINT contactSample=WM_APP+23;
constexpr UINT editorCharacter=WM_APP+27;
static HWND contactOwner;
static void forwardContact(HWND h,UINT msg,LPARAM pos){
    auto parent=GetParent(h);
    POINT pt{GET_X_LPARAM(pos),GET_Y_LPARAM(pos)};
    MapWindowPoints(h,parent,&pt,1);
    unsigned phase=1;
    if(msg==WM_LBUTTONDOWN||msg==WM_LBUTTONDBLCLK){contactOwner=h;phase=2;}
    else if(msg==WM_LBUTTONUP){contactOwner=nullptr;phase=3;}
    else if(msg==WM_CANCELMODE||msg==WM_CAPTURECHANGED){
        if(contactOwner!=h)return;
        contactOwner=nullptr;phase=5;
    }else if(msg==WM_MOUSEMOVE&&h==contactOwner){
        RECT bounds{};
        GetClientRect(parent,&bounds);
        if(!PtInRect(&bounds,pt))phase=4;
    }else if(msg==WM_MOUSELEAVE){
        // A queued leave belongs to hover tracking, which can predate
        // capture. Captured move events carry the authoritative coordinates.
        if(contactOwner&&GetCapture()==contactOwner)return;
        GetCursorPos(&pt);
        ScreenToClient(parent,&pt);
        RECT rect{};
        GetClientRect(parent,&rect);
        if(PtInRect(&rect,pt))return;
        phase=4;
    }
    SendMessageW(parent,contactSample,phase,MAKELPARAM(pt.x,pt.y));
}
constexpr UINT focusAfterLayout=WM_APP+22;
static void applyControlFocus(HWND parent,WidgetSet& set=primaryWidgets){
    auto& pendingFocus=set.pendingFocus;
    auto& widgets=set.active;
    auto& syncing=set.syncing;
    auto h=pendingFocus;
    if(!h||syncing||!IsWindowVisible(parent))return;
    pendingFocus=nullptr;
    auto it=widgets.find(GetDlgCtrlID(h));
    if(it!=widgets.end()&&it->second.window==h&&!(it->second.flags&65)&&GetFocus()!=h)
        SetFocus(h);
}
static void invalidateControl(){
    if(!renderer||syncing||!plane)return;
    if(!overlayDirty)overlayDirty=PostMessageW(GetParent(plane),refreshOverlay,0,0)!=0;
}
static LRESULT CALLBACK inputProc(HWND h,UINT msg,WPARAM key,LPARAM l){
    ActiveControl active(h);
    auto original=reinterpret_cast<WNDPROC>(GetWindowLongPtrW(h,GWLP_USERDATA));
    if(!original)return DefWindowProcW(h,msg,key,l);
    if(msg==WM_PAINT){ValidateRect(h,nullptr);return 0;}
    if(msg==WM_ERASEBKGND)return 1;
    if((msg==WM_GETOBJECT||msg==WM_SETFOCUS)&&!syncing&&!primaryWidgets.placements.empty())
        SendMessageW(GetParent(h),placeProviders,focusPlacement,GetDlgCtrlID(h));
    if(msg==WM_NCHITTEST){
        const auto it=widgets.find(GetDlgCtrlID(h));
        if(it!=widgets.end()&&(it->second.dragHandle||it->second.outsideClip(l)))return HTTRANSPARENT;
    }
    auto control=widgets.find(GetDlgCtrlID(h));
    const bool editField=control!=widgets.end()&&control->second.role==5;
    if(control!=widgets.end()&&control->second.editor()){
        auto& w=control->second;
        if(msg==WM_IME_STARTCOMPOSITION)w.composing=true;
        if(msg==WM_IME_ENDCOMPOSITION||msg==WM_KILLFOCUS)w.composing=false;
        if(msg==WM_KILLFOCUS)w.highSurrogate=0;
        if(msg==WM_UNICHAR&&key==UNICODE_NOCHAR)return TRUE;
        // Let the input method keep its preedit. Dispatch only complete
        // Unicode scalars, never a partial UTF-16 surrogate or control key.
        if(msg==WM_CHAR||msg==WM_IME_CHAR||msg==WM_UNICHAR){
            if(syncing||GetFocus()!=h||(w.flags&65))return 0;
            auto high=w.highSurrogate;
            w.highSurrogate=0;
            if(key>=0xd800&&key<=0xdbff){w.highSurrogate=U(key);return 0;}
            if(key>=0xdc00&&key<=0xdfff){
                if(!high)return 0;
                key=0x10000+((high-0xd800)<<10)+key-0xdc00;
            }
            if(key>=32&&key!=127&&key<=0x10ffff)
                SendMessageW(GetParent(h),editorCharacter,GetDlgCtrlID(h),LPARAM(key));
            return 0;
        }
    }
    const bool number=editField&&(control->second.flags&2);
    if(editField&&msg==WM_IME_STARTCOMPOSITION)control->second.composing=true;
    if(number){
        auto& w=control->second;
        if(msg==WM_LBUTTONDOWN)w.firstClick=(w.flags&32)&&GetFocus()!=h;
        if(msg==WM_LBUTTONDBLCLK&&!w.composing){SendMessageW(h,EM_SETSEL,0,-1);return 0;}
        // Single-line EDIT keeps one reversible group. EM_UNDO repeats
        // that change after an undo, including for keyboard Ctrl+Y.
        if(msg==WM_CHAR&&!w.composing&&(key==25||key==26)){
            if((key==25)==w.redoReady&&SendMessageW(h,EM_CANUNDO,0,0)){
                w.redoReady=key==26;
                SendMessageW(h,EM_UNDO,0,0);
            }
            return 0;
        }
        if(msg==WM_SETTEXT||msg==WM_PASTE||msg==WM_CUT||msg==WM_CLEAR||msg==EM_REPLACESEL||
            (msg==WM_KEYDOWN&&key==VK_DELETE)||(msg==WM_CHAR&&(key>=32||key==8)))w.redoReady=false;
    }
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
    if(msg==WM_LBUTTONDOWN)keyboard=false;
    if(msg==WM_KEYDOWN)keyboard=true;
    if(!syncing&&renderer&&(msg==WM_MOUSEMOVE||msg==WM_MOUSELEAVE||msg==WM_LBUTTONDOWN||
        msg==WM_LBUTTONDBLCLK||msg==WM_LBUTTONUP||msg==WM_CANCELMODE||msg==WM_CAPTURECHANGED)){
        auto it=widgets.find(GetDlgCtrlID(h));
        if(it!=widgets.end()&&(it->second.role!=5||msg==WM_MOUSEMOVE||msg==WM_MOUSELEAVE))forwardContact(h,msg,l);
    }
    auto result=CallWindowProcW(original,h,msg,key,l);
    if(editField&&!syncing){
        // The original procedure may have replaced the editor via EN_CHANGE.
        auto it=widgets.find(GetDlgCtrlID(h));
        if(it!=widgets.end()&&it->second.window==h){
            auto& w=it->second;
            if(number&&msg==WM_SETFOCUS&&(w.flags&32)&&!w.firstClick)SendMessageW(h,EM_SETSEL,0,-1);
            if(number&&msg==WM_LBUTTONUP&&w.firstClick){
                w.firstClick=false;
                DWORD a=0,b=0;
                SendMessageW(h,EM_GETSEL,(WPARAM)&a,(LPARAM)&b);
                if(a==b)SendMessageW(h,EM_SETSEL,0,-1);
            }
            if(msg==WM_IME_ENDCOMPOSITION&&w.composing){
                w.composing=false;
                SendMessageW(GetParent(h),WM_COMMAND,MAKEWPARAM(GetDlgCtrlID(h),EN_CHANGE),(LPARAM)h);
            }
        }
    }
    if(plane&&!syncing)switch(msg){
        case WM_SETFOCUS:case WM_KILLFOCUS:case WM_KEYUP:case WM_KEYDOWN:
        case WM_LBUTTONDOWN:case WM_LBUTTONUP:case WM_CHAR:case EM_SETSEL:
        case EM_SCROLLCARET:case WM_HSCROLL:
        case WM_IME_COMPOSITION:case WM_IME_ENDCOMPOSITION:case BM_SETSTATE:
            invalidateControl();break;
        case WM_MOUSEMOVE:
            if(hotControl!=h&&renderer){
                TRACKMOUSEEVENT tracking{sizeof tracking,TME_LEAVE,h,0};
                if(TrackMouseEvent(&tracking)){hotControl=h;invalidateControl();}
            }else if(key&MK_LBUTTON)invalidateControl();
            break;
        case WM_MOUSELEAVE:
            if(hotControl==h){hotControl=nullptr;invalidateControl();}
            break;
    }
    return result;
}
struct WindowBatch {
    struct Change {HWND window;U x,y,w,h;UINT flags;};
    std::vector<Change> changes;
    bool reordered=false;
    void move(Widget& item,U x,U y,U w,U h){
        item.x=x;item.y=y;item.w=w;item.h=h;
        changes.push_back({item.window,x,y,w,h,0});
    }
    void visibility(HWND h,bool show){
        // A returning provider can also move in this pass. Submit both
        // changes together so it never appears at its previous bounds.
        const UINT flag=show?SWP_SHOWWINDOW:SWP_HIDEWINDOW;
        if(!changes.empty()&&changes.back().window==h)changes.back().flags|=flag;
        else changes.push_back({h,0,0,0,0,SWP_NOMOVE|SWP_NOSIZE|flag});
        reordered=true;
    }
    void apply(HWND parent){
        if(changes.empty())return;
        // The D3D plane owns painting. Toggling WM_SETREDRAW individually
        // recalculates visibility for every sibling on a page switch.
        constexpr UINT flags=SWP_NOZORDER|SWP_NOACTIVATE|SWP_NOREDRAW;
        HDWP batch=changes.size()>1?BeginDeferWindowPos(int(changes.size())):nullptr;
        for(const auto& p:changes){
            if(!batch)break;
            batch=DeferWindowPos(batch,p.window,nullptr,p.x,p.y,p.w,p.h,flags|p.flags);
        }
        if(!batch||!EndDeferWindowPos(batch)){
            for(const auto& p:changes)
                if(!SetWindowPos(p.window,nullptr,p.x,p.y,p.w,p.h,flags|p.flags))throw E_FAIL;
        }
        if(reordered)NotifyWinEvent(EVENT_OBJECT_REORDER,parent,OBJID_CLIENT,CHILDID_SELF);
    }
};
// The window pump runs a small batch only after checking input and the
// frame clock. A hit test or accessibility query can jump the queue.
static void placePending(HWND parent,WPARAM reason,LPARAM value){
    auto& list=primaryWidgets.placements;
    if(syncing||list.empty())return;
    POINT point{GET_X_LPARAM(value),GET_Y_LPARAM(value)};
    if(reason==pointerPlacement)ScreenToClient(parent,&point);
    auto contains=[&](const auto& r){
        return U(point.x)-r.x<r.w&&U(point.y)-r.y<r.h;
    };
    WindowBatch batch;
    for(size_t i=list.size();i;){
        const auto& p=list[--i];
        if(reason==focusPlacement&&p.id!=U(value))continue;
        auto it=widgets.find(p.id);
        if(it!=widgets.end()){
            auto& item=it->second;
            // Static labels and HTTRANSPARENT drag targets don't receive
            // clicks. The canvas already has their exact hit geometry.
            if(reason==pointerPlacement&&(item.role==2||item.dragHandle))continue;
            if(reason==contextPlacement&&!item.dragHandle)continue;
            if((reason==pointerPlacement||reason==contextPlacement)&&!contains(item)&&!contains(p))continue;
            batch.move(item,p.x,p.y,p.w,p.h);
        }
        list[i]=list.back();
        list.pop_back();
        if(reason==idlePlacement)break;
    }
    if(batch.changes.empty())return;
    syncing=true;
    batch.apply(parent);
    syncing=false;
}
// The drawing thread consumes every coloured row in the original display
// list. A monospace group may additionally provide the unwrapped passage
// for Assistive Technology. Use its first source label as the native anchor,
// so soft wraps and line numbers do not split a screen reader's narration.
struct NativeControls {
    std::map<U,ui::Control> passages;
    std::vector<ui::Control> shielded;
    std::vector<const ui::Control*> nodes;
    NativeControls(const ui::Scene& scene,bool holdLabels){
        const auto& controls=scene.controls;
        nodes.reserve(controls.size());
        if(!scene.occluders.empty())shielded.reserve(controls.size());
        // Only opt in for a group with a real, visible syntax row. An
        // ordinary monospace group must keep its own child providers.
        // During a splitter drag the existing STATIC providers are pinned.
        // Avoid copying entire passages that this pass won't install.
        if(!holdLabels)for(const auto& n:controls){
            if(n.role==1&&n.parent&&(n.flags&128)&&!n.value.empty()){
                passages[n.id]={n.x,n.y,n.w,n.h,0,n.parent,2,n.flags,n.size,n.ink,n.value,{}};
            }else if(!passages.empty()&&n.role==2&&(n.flags&128)&&!(n.flags&64)&&
                     n.value.compare(0,4,"JAL1")==0){
                auto it=passages.find(n.parent);
                if(it!=passages.end()&&!it->second.id)it->second.id=n.id;
            }
        }
        for(const auto& n:controls){
            if(holdLabels&&n.role==2)continue;
            if(n.role==2&&!passages.empty()){
                auto it=passages.find(n.parent);
                if(it!=passages.end()&&it->second.id){
                    if(it->second.id==n.id)nodes.push_back(&it->second);
                    continue;
                }
            }
            // Hide covered providers from input without hiding their
            // unclipped caption on the separate D3D text pass.
            const auto blocked=[&](const ui::Frame::Occluder& c){
                return c.shield&&ui::ControlRegion::overlaps(n,size_t(&n-controls.data()),c);
            };
            if(n.interactive()&&!(n.flags&64)&&std::any_of(scene.occluders.begin(),scene.occluders.end(),blocked)){
                shielded.push_back(n);
                shielded.back().flags=(n.flags&~4u)|64;
                nodes.push_back(&shielded.back());
            }else nodes.push_back(&n);
        }
    }
};
// A press may request focus, then receive a captured move or release
// before the posted focusAfterLayout message is delivered. None of these
// continuation events is a new focus decision. A fresh request, removal
// or disabling of the target still wins during reconciliation.
static bool retainDeferredFocus(U kind,U contact=0){
    return kind==9||kind==12||kind==14||kind==15||kind==16||kind==17||kind==24||kind==25||(kind==1&&contact!=2);
}
enum class WidgetPass { normal, pointer, transition, animation, wheel, idle };
static void syncWidgets(HWND parent,U dpi,bool preserveFocus=false,const ui::Scene& source=scene,
                        WidgetSet& set=primaryWidgets,WNDPROC handler=inputProc,WidgetPass pass=WidgetPass::normal){
    auto& widgets=set.active;
    auto& parked=set.parked;
    auto& syncing=set.syncing;
    auto& pendingFocus=set.pendingFocus;
    auto& widgetFrame=set.generation;
    syncing=true;
    bool hiddenParent=!IsWindowVisible(parent);
    ++widgetFrame;
    WindowBatch batch;
    HWND focus=GetFocus(),capture=GetCapture(),requested=nullptr,retained=nullptr;
    // Keep actual HWND bounds separate from the current scene. Reconcile
    // against the latest frame even if another drag starts before we finish.
    const bool dragging=capture==parent&&(&set==&primaryWidgets);
    // The D3D plane already shows the current geometry. Coalesce movement
    // of its transparent providers during a transition. Hit testing, focus
    // and accessibility queries can still place an individual HWND on demand.
    // Bound deferral for continuous clocks (loading indicators, hint timers).
    const bool wheel=pass==WidgetPass::wheel;
    const bool ticking=(wheel||pass==WidgetPass::animation||pass==WidgetPass::transition)&&!dragging;
    const auto now=ticking?FrameTrace::now():0;
    // A real command can interrupt a tooltip timer whose deferral
    // already expired. Start another bounded interval for the new motion.
    const bool restart=pass==WidgetPass::transition&&now>=set.animationDeadline&&!source.app.inputClock;
    // A new wheel packet extends the burst. Repositioning the entire
    // previous viewport between detents competes with the frame clock.
    if(ticking&&(wheel||!set.animationDeadline||restart))set.animationDeadline=now+190000;
    const bool coalesce=ticking&&now<set.animationDeadline;
    const bool flush=set.animationDeadline&&!coalesce;
    if(coalesce)set.settleAfter=std::min(set.animationDeadline,now+20000);
    else if(flush){
        // A long-lived input clock must not keep restarting this window.
        // Let the pump drain pending placements between subsequent ticks.
        if(!ticking)set.animationDeadline=0;
        set.settleAfter=0;
    }
    // Reuse the bounded idle queue at the end too. Moving the entire
    // viewport in the last tick would stall the next input packet.
    const bool settling=coalesce||set.movedDuringCapture||set.labelsPending||!set.placements.empty();
    // Allow an immediate follow-up click or another drag to supersede the
    // pending layout. This deadline only applies to background placement.
    if(!dragging&&set.movedDuringCapture)set.settleAfter=FrameTrace::now()+8000;
    set.placements.clear();
    set.movedDuringCapture=false;
    // Row/column resizing can change the number and IDs of text rows on
    // every step. Keep the previous STATIC providers until the final layout.
    // Buttons, ranges, fields and focus requests still reconcile normally.
    // An input event can replace the document even while a popup is
    // animating. Expose its complete text synchronously, including undo.
    const bool holdLabels=(coalesce&&pass==WidgetPass::animation)||
                          (dragging&&(source.app.cursor==1||source.app.cursor==2))||
                          (set.labelsPending&&!dragging&&pass==WidgetPass::pointer);
    set.labelsPending=holdLabels;
    if(holdLabels){
        set.movedDuringCapture=dragging;
        for(auto& pair:widgets)if(pair.second.role==2)pair.second.used=widgetFrame;
    }
    NativeControls native(source,holdLabels);
    for(auto n:native.nodes){
        auto it=widgets.find(n->id);
        // An ID reused by another role always retires the old provider.
        if(it!=widgets.end())it->second.used=it->second.role==n->role?widgetFrame:0;
    }
    // Rows can enter and leave the viewport together. Bound their native
    // lifetime changes too, so the next pointer sample can interrupt them.
    unsigned changedLabels=0;
    auto deferLabel=[&](){
        if(pass!=WidgetPass::idle||changedLabels++<2)return false;
        set.labelsPending=true;
        return true;
    };
    for(auto it=widgets.begin();it!=widgets.end();){
        auto& item=it->second;
        if(item.used==widgetFrame){++it;continue;}
        if(item.role==2&&item.used!=0&&deferLabel()){++it;continue;}
        auto h=item.window;
        if(h==pendingFocus)pendingFocus=nullptr;
        // Never retain an editor, an in-flight click, or a captured control.
        if(item.role!=5&&h!=capture&&h!=focus&&!ActiveControl::contains(h)){
            if(hotControl==h)hotControl=nullptr;
            if(!(item.flags&64))batch.visibility(h,false);
            SetWindowLongPtrW(h,GWLP_ID,0);
            item.flags|=64;
            item.used=widgetFrame;
            parked.emplace(WidgetKey{it->first,item.role},std::move(item));
        }else discard(item);
        it=widgets.erase(it);
    }
    bool titled=false;
    std::vector<U> hexGroups;
    for(auto p:native.nodes){
        const auto& n=*p;
        if(n.role==1||n.role==13||n.role==8){
            if(n.role==1&&(n.flags&2)&&n.value=="JAL:hex")hexGroups.push_back(n.id);
            if(!n.parent&&!titled){
                if(valueOf(parent)!=n.name)SetWindowTextW(parent,wide(n.name).c_str());
                titled=true;
            }
            continue;
        }
        if(pass==WidgetPass::idle&&n.role==2){
            auto existing=widgets.find(n.id);
            if((existing==widgets.end()||existing->second.accessibleText!=n.accessibleName())&&deferLabel())continue;
        }
        auto& item=widgets[n.id];
        bool edit=n.role==5;
        auto scale=[dpi](U v){return MulDiv(v,dpi,96);};
        U x=scale(n.x),y=scale(n.y),width=scale(n.w),height=scale(n.h);
        const bool mark=n.choiceMark();
        const auto& text=edit?n.value:n.accessibleName();
        const bool tab=n.interactive()&&((n.flags&128)||!n.hexByte()||
            std::find(hexGroups.begin(),hexGroups.end(),n.parent)==hexGroups.end());
        if(!item.window){
            auto old=parked.find({n.id,n.role});
            if(old!=parked.end()){
                item=std::move(old->second);
                parked.erase(old);
                SetWindowLongPtrW(item.window,GWLP_ID,n.id);
            }
        }
        if(!item.window){
            DWORD style=WS_CHILD|WS_CLIPSIBLINGS;
            if(hiddenParent&&!(n.flags&64))style|=WS_VISIBLE;
            item.tabStop=tab;
            if(tab)style|=WS_TABSTOP;
            if(edit)style|=ES_AUTOHSCROLL;
            else if(n.interactive())style|=BS_NOTIFY|(n.role==4?BS_AUTOCHECKBOX:BS_PUSHBUTTON);
            else style|=SS_LEFT;
            item.window=CreateWindowExW(WS_EX_NOPARENTNOTIFY,edit?L"EDIT":n.interactive()?L"BUTTON":L"STATIC",
                edit?L"":wide(text).c_str(),style,x,y,width,height,parent,(HMENU)(uintptr_t)n.id,GetModuleHandleW(nullptr),nullptr);
            if(!item.window)throw E_FAIL;
            item.role=n.role;
            item.x=x;item.y=y;item.w=width;item.h=height;
            if(!edit)item.accessibleText=text;
            item.flags=style&WS_VISIBLE?0:64;
            auto proc=GetWindowLongPtrW(item.window,GWLP_WNDPROC);
            SetWindowLongPtrW(item.window,GWLP_USERDATA,proc);
            SetWindowLongPtrW(item.window,GWLP_WNDPROC,(LONG_PTR)handler);
            if(edit)SendMessageW(item.window,EM_SETLIMITTEXT,4096,0);
        }
        HWND h=item.window;
        if(item.tabStop!=tab){
            auto style=GetWindowLongPtrW(h,GWL_STYLE);
            SetWindowLongPtrW(h,GWL_STYLE,tab?style|WS_TABSTOP:style&~WS_TABSTOP);
            item.tabStop=tab;
        }
        item.gridEdit=n.role==5&&n.parent&&std::any_of(source.controls.begin(),source.controls.end(),
            [&](const auto& g){return g.id==n.parent&&g.role==1&&(g.flags&56)==16;});
        item.gridPicker=item.gridEdit&&(n.flags&32)&&std::any_of(source.controls.begin(),source.controls.end(),
            [&](const auto& g){return g.id==n.id+1&&g.parent==n.parent&&g.role==13&&!(g.flags&64);});
        item.dragHandle=n.role==3&&(n.flags&40)==32&&n.name==" ";
        bool fresh=!item.dpi;
        U changed=item.flags^n.flags;
        const bool readOnly=n.field.readOnly()||(n.flags&18)==18;
        if(edit&&(fresh||item.fieldReadOnly!=readOnly)){
            SendMessageW(h,EM_SETREADONLY,readOnly,0);
            item.fieldReadOnly=readOnly;
        }
        if(edit&&(fresh||(changed&128)))
            SendMessageW(h,EM_SETPASSWORDCHAR,(n.flags&128)?0x2022:0,0);
        const bool fontChanged=edit&&(!item.font||item.size!=n.size||item.dpi!=dpi||(changed&16)||item.fieldMono!=n.field.monospace());
        if(fontChanged){
            // The system edit context needs matching metrics for IME and hit testing.
            HFONT font=CreateFontW(-scale(n.size),0,0,0,(n.flags&16)?FW_SEMIBOLD:FW_NORMAL,
                FALSE,FALSE,FALSE,DEFAULT_CHARSET,0,0,CLEARTYPE_QUALITY,0,n.field.monospace()?L"Consolas":controlFace());
            SendMessageW(h,WM_SETFONT,(WPARAM)font,FALSE);
            item.fieldMono=n.field.monospace();
            if(item.font)DeleteObject(item.font);
            item.font=font;
        }
        // Changing padding or adding a prefix is a layout change, not a
        // text edit. Preserve the HWND, IME context, undo stack and selection.
        item.fieldClipped=n.field.clipped();
        if(item.fieldClipped){
            // Round the two visible edges in surface space before converting
            // to client pixels. A partial field keeps the original EDIT size.
            auto local=[&](U origin,U offset)->LONG{return scale(origin+offset)-scale(origin);};
            item.fieldClip={local(n.x,LOWORD(n.field.clipX)),local(n.y,LOWORD(n.field.clipY)),
                            local(n.x,n.w-HIWORD(n.field.clipX)),local(n.y,n.h-HIWORD(n.field.clipY))};
        }
        const U margins=n.field.custom()?n.field.horizontal:MAKELONG(10,10);
        if(edit&&(fontChanged||item.margins!=margins)){
            auto inset=[&](U v){return std::min(65534,scale(v));};
            SendMessageW(h,EM_SETMARGINS,EC_LEFTMARGIN|EC_RIGHTMARGIN,
                         MAKELPARAM(inset(LOWORD(margins)),inset(HIWORD(margins))));
            item.margins=margins;
        }
        item.size=n.size;item.dpi=dpi;item.flags=n.flags;
        if(item.x!=x||item.y!=y||item.w!=width||item.h!=height){
            bool immediate=edit||fresh||(changed&64)||(!dragging&&(h==capture||h==focus));
            if(dragging&&!immediate)set.movedDuringCapture=true;
            else if(settling&&!immediate&&h!=pendingFocus&&!(n.flags&4)){
                set.placements.push_back({n.id,x,y,width,height});
            }else batch.move(item,x,y,width,height);
        }
        if(changed&64){
            if(edit||h==focus||h==capture)ShowWindow(h,n.flags&64?SW_HIDE:SW_SHOWNA);
            else batch.visibility(h,!(n.flags&64));
        }
        if((fresh?n.flags:changed)&1)EnableWindow(h,n.enabled());
        if(edit?!item.composing&&valueOf(h)!=text:item.accessibleText!=text){
            if(edit&&(n.flags&128)){
                DWORD end=0;
                SendMessageW(h,EM_GETSEL,0,(LPARAM)&end);
                int tail=std::max(0,GetWindowTextLengthW(h)-int(end));
                auto mask=wide(text);
                SetWindowTextW(h,mask.c_str());
                int at=std::max(0,int(mask.size())-tail);
                SendMessageW(h,EM_SETSEL,at,at);
            }else if(edit&&(n.flags&2)&&h==focus){
                DWORD a=0,b=0;
                SendMessageW(h,EM_GETSEL,(WPARAM)&a,(LPARAM)&b);
                auto next=wide(text);
                const int length=GetWindowTextLengthW(h);
                const int tail=std::max(0,length-int(b));
                SetWindowTextW(h,next.c_str());
                const int at=std::max(0,int(next.size())-tail);
                if((n.flags&32)&&length&&a==0&&!tail)SendMessageW(h,EM_SETSEL,0,-1);
                else SendMessageW(h,EM_SETSEL,at,at);
            }else if(edit)SetWindowTextW(h,wide(text).c_str());
            else{
                // The D3D plane paints the caption. Keep the native name
                // current without making BUTTON paint every recycled row.
                DefWindowProcW(h,WM_SETTEXT,0,(LPARAM)wide(text).c_str());
            }
            if(!edit)item.accessibleText=text;
        }
        if(n.role==3){
            const auto type=mark?(n.value=="JAL:radio"?BS_RADIOBUTTON:BS_3STATE):BS_PUSHBUTTON;
            if((GetWindowLongPtrW(h,GWL_STYLE)&BS_TYPEMASK)!=type)SendMessageW(h,BM_SETSTYLE,type,FALSE);
            if(mark)SendMessageW(h,BM_SETCHECK,n.value=="JAL:mixed"?BST_INDETERMINATE:n.selected()?BST_CHECKED:BST_UNCHECKED,0);
        }
        if(n.role==4&&(fresh||(changed&2)))SendMessageW(h,BM_SETCHECK,n.selected()?BST_CHECKED:BST_UNCHECKED,0);
        item.annotations.update(h,n);
        if((n.flags&69)==4)requested=h;
        if(preserveFocus&&h==pendingFocus&&!(n.flags&65))retained=h;
    }
    batch.apply(parent);
    // Let WM_COMMAND report the real focus change after reconciliation.
    // Doing this while syncing swallows BN/EN_SETFOCUS and the next arrow
    // key starts from the old row. Only the last live request may run.
    // Preserve a queued request only while its live provider is enabled.
    if(!requested)requested=retained;
    if(requested&&GetFocus()!=requested){
        if(!pendingFocus&&!hiddenParent&&!PostMessageW(parent,focusAfterLayout,0,0))throw E_FAIL;
        pendingFocus=requested;
    }else pendingFocus=nullptr;
    if(parked.size()>maxParked){
        // Partition once, after the batch has finished using the HWNDs.
        // Evicting a whole page by repeatedly scanning the map is quadratic.
        std::vector<decltype(parked.begin())> candidates;
        candidates.reserve(parked.size());
        for(auto it=parked.begin();it!=parked.end();++it)candidates.push_back(it);
        auto first=candidates.begin()+maxParked;
        std::nth_element(candidates.begin(),first,candidates.end(),
            [](auto a,auto b){return a->second.used>b->second.used;});
        for(auto it=first;it!=candidates.end();++it){
            discard((*it)->second);
            parked.erase(*it);
        }
    }
    syncing=false;
}
