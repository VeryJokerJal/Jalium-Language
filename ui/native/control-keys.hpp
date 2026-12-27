#pragma once
#include "commands.hpp"

namespace ui {
// The host owns layout-specific text, composition, selection and clipboard
// access. Only commands with a scene-level meaning should reach Window.
enum class KeyRoute { system,command,activate,text,clipboard,tab };

inline bool drawnHandle(const Control& c){
    return c.role==3&&(c.flags&40)==32&&c.name==" ";
}
inline KeyRoute keyRoute(const Control* c,bool gridEdit,U code,U mods,bool composing=false){
    if(composing||(c&&(!c->enabled()||(c->flags&64))))return KeyRoute::system;
    const bool field=c&&c->role==5;
    const bool handle=c&&drawnHandle(*c);
    const bool grid=handle&&(c->flags&144)==128;
    const bool plain=!(mods&14);
    const bool shortcut=(mods&6)==2&&code>='A'&&code<='Z';
    if(grid&&shortcut&&(code=='C'||code=='X'||code=='V'))return KeyRoute::clipboard;
    if((grid||(field&&gridEdit))&&code==9&&plain)return KeyRoute::tab;
    if(code==27)return KeyRoute::command;
    if(field){
        const bool step=((c->flags&34)&&(code==38||code==40))||
            ((c->flags&2)&&(code==33||code==34||((mods&2)&&(code==35||code==36))));
        return code==13||step?KeyRoute::command:KeyRoute::system;
    }
    const bool menu=handle&&(code==93||(code==121&&(mods&1)));
    const bool zoom=handle&&!(c->flags&144)&&plain&&
        (code==187||code==189||code==48||code==107||code==109||code==96);
    if(menu||zoom||shortcut||(code>=33&&code<=40)||code==113||
       (grid&&(code==32||code==46||code==13||code==116)))return KeyRoute::command;
    if(grid&&plain)return KeyRoute::text; // Only if the host has printable text.
    if(handle&&plain&&(code==13||code==32))return KeyRoute::activate;
    return KeyRoute::system;
}

// USB HID Keyboard/Keypad usage page (UIKey.keyCode). Use the layout's
// character for letter shortcuts and punctuation, never for text insertion.
inline U hidKey(U usage,U character){
    if(character>='a'&&character<='z')character-=32;
    if(character>='A'&&character<='Z')return character;
    if(character=='+'||character=='=')return 187;
    if(character=='-')return 189;
    if(character=='0')return 48;
    switch(usage){
        case 40:case 88:case 158:return 13;
        case 41:return 27;
        case 43:return 9;
        case 44:return 32;
        case 59:return 113;
        case 62:return 116;
        case 67:return 121;
        case 74:return 36;
        case 75:return 33;
        case 76:return 46;
        case 77:return 35;
        case 78:return 34;
        case 79:return 39;
        case 80:return 37;
        case 81:return 40;
        case 82:return 38;
        case 86:return 109;
        case 87:return 107;
        case 98:return 96;
        case 101:return 93;
        default:return 0;
    }
}
}
