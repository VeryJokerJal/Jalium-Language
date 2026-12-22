#pragma once
#include "../layers.hpp"
#include <cstring>
#include <vector>

namespace ui {
// A single read-only word stream per submission. All dispatches refer to the
// same immutable atlas, geometry and parameters. Only the job index changes.
struct ComputePlan {
    std::vector<U> args,jobs;
    U pitch=0,height=0,width=0;
    U planeBytes()const{return pitch*height*4;}
    U resultOffset()const{return planeBytes()*3;}
    U storageBytes()const{return planeBytes()*4;}
    U add(const void* p,U n){
        U at=U(args.size());
        args.resize(at+n/4);
        if(n)memcpy(args.data()+at,p,n);
        return at;
    }
    void job(Bounds box,U op,U param,U columns=0,U fill=0,U clear=0){
        if(empty(box))return;
        U packet[]={U(box.l),U(box.t),U(box.r-box.l),U(box.b-box.t),pitch,width,height,op,
                    param,columns,fill,clear};
        jobs.push_back(add(packet,sizeof packet));
    }
    bool build(const Recording& rec,const Byte* atlas,bool bgra){
        static_assert(sizeof(Quad)==18*4,"quad storage layout");
        args.clear();jobs.clear();
        width=rec.width;height=rec.height;
        // D3D12 texture footprints require a 512-byte aligned result offset.
        pitch=(width+127)&~127u;
        if(empty(rec.dirty))return true;
        add(atlas+2048,512*512);
        U start=add(rec.quads,rec.count*sizeof(Quad));
        U from=0;
        const auto c=rec.background;
        U fill=U(c.r*255+.5f)|U(c.g*255+.5f)<<8|U(c.b*255+.5f)<<16|U(c.a*255+.5f)<<24;
        // A tile sees the same subsequence it would see in full painter order.
        // Bound reference storage even for malicious overlapping full-screen lists.
        for(U i=0;i<=rec.num;++i){
            U to=i<rec.num?rec.layers[i].index:rec.count;
            if(i==0||from!=to){
                Bounds rect=i?Bounds{}:rec.initial;
                if(i)for(U j=from;j<to;++j)rect=join(rect,rec.quads[j].visible);
                rect=intersect(grid(rect),rec.initial);
                if(!empty(rect)){
                    U nx=(U(rect.r-rect.l)+15)/16,ny=(U(rect.b-rect.t)+15)/16;
                    U base=U(args.size()),tiles=nx*ny;
                    if(base+2*tiles>4194304)return false;
                    args.resize(base+tiles*2);
                    for(int pass=0;pass<2;++pass){
                        U refs=0;
                        for(U j=from;j<to;++j){
                            auto v=intersect(grid(rec.quads[j].visible),rect);
                            if(empty(v))continue;
                            U left=U(v.l-rect.l)/16,right=(U(v.r-rect.l)+15)/16;
                            U top=U(v.t-rect.t)/16,bottom=(U(v.b-rect.t)+15)/16;
                            refs+=(right-left)*(bottom-top);
                            if(refs>4194304)return false;
                            for(U y=top;y<bottom;++y)for(U x=left;x<right;++x){
                                U at=base+2*(y*nx+x);
                                if(pass==0)++args[at+1];
                                else args[args[at]+args[at+1]++]=start+j*18;
                            }
                        }
                        if(pass==0){
                            U offset=U(args.size());
                            if(offset+refs>4194304)return false;
                            for(U t=0;t<tiles;t++){
                                U at=base+2*t;
                                args[at]=offset;offset+=args[at+1];args[at+1]=0;
                            }
                            args.resize(offset);
                        }
                    }
                    job(rect,0,base,nx,fill,i==0);
                }
            }
            from=to;
            if(i==rec.num)break;
            const auto& r=rec.regions[i];
            if(empty(r.output))continue;
            U p=add(rec.layers[i].data,sizeof rec.layers[i].data);
            if(rec.layers[i].length){
                add(rec.mesh+rec.layers[i].first,rec.layers[i].length*4);
                job(r.output,5,p);
                continue;
            }
            job(r.horizontal,1,p);
            job(r.vertical,2,p);
            job(r.output,3,p);
        }
        job(rec.dirty,4,bgra);
        return true;
    }
};
}
