// Load a packaged desktop scene twice without a display, pipes or child processes.
#include "../ui/native/host.hpp"
#include <cassert>
#include <cstdio>
#include <fstream>
#include <iterator>

static bool contains(const ui::Scene& scene,const std::string& value){
    return std::search(scene.frame.begin(),scene.frame.end(),value.begin(),value.end(),
        [](ui::Byte a,char b){return a==static_cast<ui::Byte>(b);})!=scene.frame.end();
}
int main(int argc,char** argv){
    if(argc!=3)return 64;
    std::ifstream input(argv[1],std::ios::binary);
    std::vector<ui::Byte> image((std::istreambuf_iterator<char>(input)),{});
    assert(image.size()>40);
    // Reject stale packages, truncation, other CPUs and invalid offsets
    // before attempting to execute any part of the in-memory test data.
    ui::App invalid;
    assert(!invalid.start(image.data(),image.size()-1));
    for(unsigned i:{0,7,15,19,23,28}){
        image[i]^=(i==28?1:0x80);
        assert(!invalid.start(image.data(),image.size()));
        image[i]^=(i==28?1:0x80);
    }
    const std::string name=argv[2];
    const bool desktop=name=="Desktop",catalogue=name=="Catalogue";
    const std::string expected=catalogue?"LineChart":desktop?"山海之间":"潮汐";
    const std::string text=catalogue?"Calendar":"海潮";
    const std::string result=catalogue?"2026-12-22":desktop?"70%":"75%";
    ui::Scene a,b;
    for(auto* scene:{&a,&b}){
        scene->atlas.resize(ui::atlasBytes);
        scene->expandVertices=false;
        assert(scene->app.start(argv[1]));
        assert(scene->update(1,900,560,0,0,0,900,560));
        assert(contains(*scene,expected));
    }
    assert(a.update(7,900,560,catalogue?5:desktop?3:10,0,0,900,560,text));
    assert(contains(a,text));
    assert(b.update(15,900,560,0,0,0,900,560));
    assert(contains(b,expected));
    assert(a.update(6,900,560,catalogue?30:desktop?6:19,0,0,900,560));
    assert(contains(a,result));
    // Reject invalid input without starting or waiting for a new process.
    assert(!b.update(7,900,560,10,0,0,900,560,std::string(4097,'x')));
    assert(b.update(1,900,560,0,0,0,900,560));
    assert(b.app.request(4,1,1,0,0,1000,0,b.frame,{}));
    assert(!b.update(1,900,560,0,0,0,900,560));
    std::printf("ok  %s, input, two independent JAL instances, close\n",argv[2]);
}
