#pragma once
// Keep the OS window manager (snap, resize, system menu, Alt+F4) but
// extend the client area through the caption. Coordinates below it are JUI1.
static int captionHeight(HWND w){return MulDiv(36,GetDpiForWindow(w),96);}
static int hoverButton,pressedButton;
static int buttonAt(HWND w,int x,int y){
    RECT r;GetClientRect(w,&r);
    if(x<0||x>=r.right||y<0||y>=captionHeight(w))return 0;
    int button=1+(r.right-1-x)/MulDiv(46,GetDpiForWindow(w),96);
    return button<=3?button:0;
}
static int hitFrame(HWND w,LPARAM point){
    POINT p{GET_X_LPARAM(point),GET_Y_LPARAM(point)};ScreenToClient(w,&p);
    RECT r;GetClientRect(w,&r);
    if(!IsZoomed(w)){
        int b=MulDiv(6,GetDpiForWindow(w),96);
        bool left=p.x<b,right=p.x>=r.right-b;
        if(p.y<b)return left?HTTOPLEFT:right?HTTOPRIGHT:HTTOP;
        if(p.y>=r.bottom-b)return left?HTBOTTOMLEFT:right?HTBOTTOMRIGHT:HTBOTTOM;
        if(left||right)return left?HTLEFT:HTRIGHT;
    }
    return p.y<captionHeight(w)&&!buttonAt(w,p.x,p.y)?HTCAPTION:HTCLIENT;
}
static void paintCaption(HWND w,HDC dc){
    RECT r;GetClientRect(w,&r);
    int dpi=GetDpiForWindow(w);
    auto px=[dpi](int x){return MulDiv(x,dpi,96);};
    r.bottom=captionHeight(w);
    auto fill=[dc](RECT area,COLORREF c){
        auto b=CreateSolidBrush(c);FillRect(dc,&area,b);DeleteObject(b);
    };
    HIGHCONTRASTW contrast{sizeof(HIGHCONTRASTW)};
    SystemParametersInfoW(SPI_GETHIGHCONTRAST,sizeof(contrast),&contrast,0);
    bool hc=contrast.dwFlags&HCF_HIGHCONTRASTON,dark=!appearance(L"AppsUseLightTheme");
    if(gpu&&gpu->width>0&&gpu->backdrop.size()>=gpu->width){
        auto c=gpu->backdrop[gpu->width/2];
        dark=3*(c>>16&255)+6*(c>>8&255)+(c&255)<1280;
    }
    auto bg=hc?GetSysColor(COLOR_WINDOW):dark?RGB(25,30,41):RGB(240,245,251);
    auto fg=hc?GetSysColor(COLOR_WINDOWTEXT):dark?RGB(237,242,251):RGB(24,42,63);
    fill(r,bg);
    auto font=CreateFontW(-px(13),0,0,0,FW_MEDIUM,0,0,0,DEFAULT_CHARSET,0,0,CLEARTYPE_QUALITY,0,controlFace());
    auto saved=SaveDC(dc);
    SelectObject(dc,font);SetBkMode(dc,TRANSPARENT);SetTextColor(dc,fg);
    RECT label{px(14),0,r.right-3*px(46),r.bottom};
    wchar_t title[512];GetWindowTextW(w,title,512);
    DrawTextW(dc,title,-1,&label,DT_SINGLELINE|DT_VCENTER|DT_END_ELLIPSIS|DT_NOPREFIX);
    SelectObject(dc,GetStockObject(DC_PEN));
    SelectObject(dc,GetStockObject(DC_BRUSH));
    for(int i=1;i<=3;i++){
        RECT box{r.right-i*px(46),0,r.right-(i-1)*px(46),r.bottom};
        bool active=hoverButton==i;
        auto c=active?(hc?GetSysColor(COLOR_HIGHLIGHT):i==1?RGB(196,43,28):dark?RGB(55,66,80):RGB(212,226,240)):bg;
        if(active)fill(box,c);
        SetDCPenColor(dc,active?(hc?GetSysColor(COLOR_HIGHLIGHTTEXT):i==1?RGB(255,255,255):fg):fg);
        SetDCBrushColor(dc,c);
        int x=(box.left+box.right)/2,y=r.bottom/2+(pressedButton==i),a=px(5);
        if(i==1){
            MoveToEx(dc,x-a,y-a,nullptr);LineTo(dc,x+a+1,y+a+1);
            MoveToEx(dc,x-a,y+a,nullptr);LineTo(dc,x+a+1,y-a-1);
        }else if(i==2){
            int d=IsZoomed(w)?px(2):0;
            if(d)Rectangle(dc,x-a+d,y-a,x+a+1,y+a-d+1);
            Rectangle(dc,x-a,y-a+d,x+a-d+1,y+a+1);
        }else{MoveToEx(dc,x-a,y,nullptr);LineTo(dc,x+a+1,y);}
    }
    RestoreDC(dc,saved);DeleteObject(font);
}
static void refreshCaption(HWND w){
    HDC dc=GetDC(w);paintCaption(w,dc);ReleaseDC(w,dc);
}
static bool frameEvent(HWND w,UINT msg,LPARAM l){
    int x=GET_X_LPARAM(l),y=GET_Y_LPARAM(l);
    int button=buttonAt(w,x,y);
    if(msg==WM_MOUSEMOVE||msg==WM_MOUSELEAVE){
        if(msg==WM_MOUSELEAVE)button=0;
        if(button!=hoverButton){
            hoverButton=button;
            if(button){
                TRACKMOUSEEVENT track{sizeof(track),TME_LEAVE,w,0};
                TrackMouseEvent(&track);
            }
            refreshCaption(w);
        }
    }
    if(msg==WM_LBUTTONDOWN&&button){
        pressedButton=button;SetCapture(w);refreshCaption(w);return true;
    }
    if(msg==WM_LBUTTONUP&&pressedButton){
        bool activate=pressedButton==button;
        pressedButton=0;ReleaseCapture();refreshCaption(w);
        if(activate)PostMessageW(w,WM_SYSCOMMAND,button==1?SC_CLOSE:button==3?SC_MINIMIZE:
            IsZoomed(w)?SC_RESTORE:SC_MAXIMIZE,0);
        return true;
    }
    if(msg==WM_CANCELMODE||msg==WM_CAPTURECHANGED)pressedButton=0;
    return pressedButton&&msg==WM_MOUSEMOVE;
}
