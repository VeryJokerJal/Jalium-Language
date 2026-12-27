// Optional metadata for monospace labels. The accessible name remains plain
// text. A JAL1 value stores 16 RGB triplets followed by a style per UTF-8 byte.
#pragma once
#include "host.hpp"

namespace ui {
struct CodeRun {
    U first,last;      // UTF-8 bytes for Pango
    U offset,length;   // UTF-16 units for DirectWrite and Cocoa
    U rgb;
};
inline std::vector<CodeRun> codeRuns(const Control& c){
    const auto& v=c.value;
    if(c.role!=2||!(c.flags&128)||v.size()!=100+c.name.size()||v.compare(0,4,"JAL1"))return {};
    U colors[16]{};
    for(U j=0;j<96;++j){
        char ch=v[j+4];
        U digit=ch>='0'&&ch<='9'?ch-'0':ch>='A'&&ch<='F'?ch-'A'+10:16;
        if(digit>15)return {};
        colors[j/6]=colors[j/6]*16+digit;
    }
    std::vector<CodeRun> runs;
    U units=0;
    for(U p=0;p<c.name.size();){
        const auto lead=static_cast<unsigned char>(c.name[p]);
        const U bytes=lead<128?1:lead<224?2:lead<240?3:4;
        const U style=v[p+100]-'A';
        if(style>=16||p+bytes>c.name.size())return {};
        // The host already validated UTF-8. Reject styles that split a scalar.
        for(U k=1;k<bytes;k++)if(v[100+p+k]!=v[100+p])return {};
        if(runs.empty()||runs.back().rgb!=colors[style])
            runs.push_back({p,p,units,0,colors[style]});
        p+=bytes;
        units+=bytes==4?2:1;
        runs.back().last=p;
        runs.back().length=units-runs.back().offset;
    }
    return runs;
}
}
