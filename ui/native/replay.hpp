#pragma once
#include "host.hpp"
namespace ui {
// Offscreen test transport: width, height, pixel width, pixel height, JUI1.
// First run the entire sequence with retained output. Only after it finishes
// rewind and check against full frames on this device, so a stale pixel can
// propagate across any number of partial updates in the first pass.
template<class Render>
int replayFile(Scene& scene,FILE* input,FILE* output,Render render){
    auto close=[](FILE* file){fclose(file);};
    std::unique_ptr<FILE,decltype(close)> source(input,close),target(output,close);
    if(!input||!output)return 74;
    // The headless Wasm reference has no OS font service. Exercise atlas
    // sampling and advances with identical synthetic coverage on every GPU.
    // Real system text is tested in the window and browser suites.
    scene.atlas.assign(atlasBytes,0);
    for(U y=0;y<4;++y)memset(scene.atlas.data()+2048+y*512,255,4);
    for(U i=1;i<=95;i++){
        U metrics[]={31+i,16*64};
        memcpy(scene.atlas.data()+8*i,metrics,8);
        for(U y=5;y<25;y++)for(U x=3;x<17;x++)
            scene.atlas[2048+(i/16*32+y)*512+i%16*32+x]=Byte((x*17+y*31+i*13)&255);
    }
    U count=0;
    bool full=false;
    for(;;){
        U info[5];
        auto n=fread(info,1,sizeof info,input);
        if(!n&&feof(input)&&count){
            if(full){
                if(fgetc(output)!=EOF||ferror(output))return 74;
                fprintf(stderr,"ok  native incremental == full, %u frames\n",count);
                return 0;
            }
            if(fflush(output)||fseek(input,0,SEEK_SET)||fseek(output,0,SEEK_SET))return 74;
            full=true;count=0;
            continue;
        }
        if(n!=sizeof info||info[4]<16||info[4]>frameLimit||!info[0]||!info[1]||!info[2]||!info[3]||
            info[0]>16384||info[1]>16384||info[2]>8192||info[3]>8192||info[2]*info[3]>16777216)return 65;
        scene.frame.resize(info[4]);
        memcpy(scene.frame.data(),info+4,4);
        if(full)scene.recording->valid=false;
        if(fread(scene.frame.data()+4,1,info[4]-4,input)!=info[4]-4||
           !scene.decode(info[0],info[1],info[2],info[3]))return 65;
        if(!scene.plan.build(*scene.recording,scene.atlas.data(),false))return 75;
        const Byte* p=render(scene.plan);
        if(!p)return 69;
        // Export straight, tightly packed RGBA8 for the browser comparison.
        std::vector<Byte> row(info[2]*4),expected(full?row.size():0);
        for(U y=0;y<info[3];++y){
            memcpy(row.data(),p+4*y*scene.plan.pitch,row.size());
            for(U x=0;x<row.size();x+=4){
                U a=row[x+3];
                if(a&&a<255)for(U i=x;i<x+3;++i)row[i]=Byte(row[i]*255/a);
            }
            if(!full){
                if(fwrite(row.data(),1,row.size(),output)!=row.size())return 74;
            }else{
                if(fread(expected.data(),1,row.size(),output)!=row.size())return 74;
                if(expected!=row){
                    fprintf(stderr,"Replay mismatch on frame %u row %u\n",count,y);
                    return 1;
                }
            }
        }
        ++count;
    }
}
}
