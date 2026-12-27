#pragma once
#include "commands.hpp"

namespace ui {
// JUI1 uses half-open DIP bounds. The presenter keeps its original layout
// when an ancestor or a later popup hides part of it. A shield revokes
// input for the whole control but leaves its uncovered text visible.
struct ControlRegion {
    struct Box {
        U left,top,right,bottom;
        bool empty()const{return left>=right||top>=bottom;}
        Box intersect(Box b)const{
            return {std::max(left,b.left),std::max(top,b.top),
                    std::min(right,b.right),std::min(bottom,b.bottom)};
        }
        bool contains(double x,double y)const{return x>=left&&x<right&&y>=top&&y<bottom;}
    };
    static Box visible(const Control& c){
        const auto& f=c.field;
        return {c.x+(f.clipX&65535),c.y+(f.clipY&65535),
                c.x+c.w-(f.clipX>>16),c.y+c.h-(f.clipY>>16)};
    }
    static Box bounds(const Frame::Occluder& r){return {r.x,r.y,r.x+r.w,r.y+r.h};}
    static bool overlaps(const Control& c,size_t index,const Frame::Occluder& r){
        return index<r.before&&!visible(c).intersect(bounds(r)).empty();
    }
    static Box content(const Control& c){
        const auto& f=c.field;
        const U legacy=c.w>20?10u:0u;
        const U l=f.custom()?f.horizontal&65535:legacy,r=f.custom()?f.horizontal>>16:legacy;
        return {c.x+l,c.y+(f.vertical&65535),c.x+c.w-r,c.y+c.h-(f.vertical>>16)};
    }

    std::vector<Box> pieces;
    bool masked=false,blocked=false;
    void reset(const Control& c,size_t index,const std::vector<Frame::Occluder>& covers){
        masked=c.cropped()||c.field.clipped();
        blocked=false;
        pieces.clear();
        const Box original=visible(c);
        if(masked&&!original.empty())pieces.push_back(original);
        for(const auto& r:covers){
            if(index>=r.before)continue;
            auto cut=bounds(r);
            if(original.intersect(cut).empty())continue;
            if(!masked){pieces.push_back(original);masked=true;}
            blocked|=r.shield;
            // Disjoint rectangles work even with overlapping popups, where
            // an even-odd path made from unmerged holes would reveal text.
            for(size_t i=pieces.size();i>0;){
                --i;
                const auto box=pieces[i],hole=box.intersect(cut);
                if(hole.empty())continue;
                pieces[i]=pieces.back();pieces.pop_back();
                if(box.top<hole.top)pieces.push_back({box.left,box.top,box.right,hole.top});
                if(hole.bottom<box.bottom)pieces.push_back({box.left,hole.bottom,box.right,box.bottom});
                if(box.left<hole.left)pieces.push_back({box.left,hole.top,hole.left,hole.bottom});
                if(hole.right<box.right)pieces.push_back({hole.right,hole.top,box.right,hole.bottom});
            }
        }
        if(masked&&pieces.empty())blocked=true;
    }
};
}
