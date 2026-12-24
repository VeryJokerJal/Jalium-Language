#pragma once
// Native JFF1 adapter. jalc owns the physical signatures and Jalium bodies.
// Pass C/assembly to the system ABI compiler over stdin. No source or shell
// command is written to the user's project. See tests/interop.mjs.
namespace interop {
using std::string;
using std::string_view;
using std::to_string;
using std::vector;
void check(bool ok) { if(!ok) problem(65,"invalid compiler C ABI image"); }
string scalar(unsigned type,bool cpp=false) {
    switch(type) {
    case 0:return "void";
    case 1:if(cpp)return "bool"; [[fallthrough]];
    case 8:return "uint8_t";
    case 16:return "uint16_t";
    case 32:return "uint32_t";
    case 64:return "uint64_t";
    case 264:return "int8_t";
    case 272:return "int16_t";
    case 288:return "int32_t";
    case 320:return "int64_t";
    case 544:return "float";
    case 576:return "double";
    default:problem(65,"invalid C ABI scalar");
    }
}
struct Argument {
    unsigned index,type;
    bool view() const {return type>=1024;}
    bool edit() const {return type>=1026;}
    unsigned unit() const {return type&1?4:1;}
};
struct Function {
    unsigned at,result,kind,words;
    bool cpp;
    string name;
    vector<Argument> args;
    string params() const {
        string s;
        for(auto a:args) {
            if (!s.empty()) s+=", ";
            string i=to_string(a.index);
            if(a.view()) {
                if(!a.edit())s+="const ";
                s+="uint"+to_string(a.unit()*8)+"_t *a"+i+", uint32_t n"+i;
            } else s+=scalar(a.type,cpp)+" a"+i;
        }
        return s.empty()?"void":s;
    }
    string declaration() const {
        return (cpp?"extern \"C++\" ":"")+scalar(result,cpp)+" "+name+"("+params()+");\n";
    }
    bool canFail() const {
        for(auto a:args) if(a.view() && a.unit()==4)return true;
        return cpp;
    }
};
struct Module {
    string_view bytes,literals;
    unsigned size,base,first,limit;
    bool mac,windows,arm,main,cpp=false,exports=false;
    vector<Function> funcs;
    unsigned word(size_t i,unsigned count=4) const {
        check(i<=bytes.size() && count<=bytes.size()-i);
        unsigned value=0;
        for(unsigned j=0;j<count;++j)value|=unsigned(uint8_t(bytes[i+j]))<<(8*j);
        return value;
    }
    Module(string_view data,string_view target):bytes(data) {
        mac=target.substr(0,6)=="macos-";
        windows=target.substr(0,8)=="windows-";
        arm=target.find("-arm64")!=string_view::npos;
        check(bytes.substr(0,4)=="JFF1");
        size=word(4);base=word(8);
        unsigned length=word(12),start=word(16),entry=word(20);
        limit=word(24);
        check(start<=bytes.size() && (!length || uint64_t(base)+length<=size));
        first=start+(windows?40:8);
        check(first<=bytes.size());
        unsigned p=28;
        while(unsigned next=word(p)) {
            unsigned at=word(p+4),kind=word(p+10,1),words=word(p+11,1),name=p+12+words*2;
            check(next>name && next<=start && next-name<=127 && at>=first && at<bytes.size() && (kind<=1 || kind==3));
            Function f{at,word(p+8,2),kind==3?0:kind,words,kind==3,string(bytes.substr(name,next-name)),{}};
            for(unsigned i=0;i<f.name.size();++i){
                char c=f.name[i];
                check(c=='_' || (c>='a'&&c<='z') || (c>='A'&&c<='Z') || (i&&c>='0'&&c<='9'));
            }
            scalar(f.result);
            check(kind!=1 || f.result);
            for(unsigned i=0;i<words;) {
                unsigned t=word(p+12+i*2,2);
                check(t && t<=1027);
                if(t<1024)scalar(t);
                f.args.push_back({i,t});
                if(t>=1024 || (t&255)==64) {
                    check(i+1<words && word(p+14+i*2,2)==t);
                    ++i;
                }
                ++i;
            }
            cpp|=f.cpp;exports|=kind==1;
            funcs.push_back(std::move(f));
            p=next;
        }
        check(uint64_t(p)+4+length<=start);
        literals=bytes.substr(p+4,length);
        main=entry!=0;
        if(entry){
            check(entry>=first && entry<bytes.size());
            funcs.push_back({entry,32,2,0,false,"main",{}});
        }
        std::sort(funcs.begin(),funcs.end(),[](auto &a,auto &b){return a.at<b.at;});
    }
    string symbol(const string &name) const {return (mac?"_":"")+name;}
    string label(const string &name,const string &at="") const {return (mac?"Ljal_":".Ljal_")+name+at;}
    string header() const {
        string out="#pragma once\n#include <stdint.h>\n#ifdef __cplusplus\n";
        for(auto &f:funcs)if(f.cpp)out+=f.declaration();
        out+="extern \"C\" {\n#endif\n";
        for(auto &f:funcs)if(!f.cpp && f.kind!=2)out+=f.declaration();
        if(exports)out+="uint32_t jal_last_status(void);\n";
        return out+"#ifdef __cplusplus\n}\n#endif\n";
    }
    string assembly() const {
        string out="__asm__(\n";
        auto line=[&](string s){out+="\""+s+"\\n\"\n";};
        auto branch=[&](const string &name){
            // Fixed eight-byte slots, even with assembler relaxation.
            if(arm){line("b "+name);line("nop");}
            else {line(".byte 233");line(".long "+name+" - . - 4");line(".byte 144,144,144");}
        };
        line(".text");line(".p2align 4");
        if(windows){branch("GetStdHandle");branch("ReadFile");branch("WriteFile");}
        branch(label("trap"));
        if(windows)branch("GetLastError");
        size_t pos=first;
        auto emit=[&](size_t end){
            check(pos<=end && end<=bytes.size());
            while(pos<end){
                size_t last=std::min(end,pos+128);
                string s=".byte ";
                while(pos<last){s+=to_string(uint8_t(bytes[pos++]));if(pos!=last)s+=',';}
                line(s);
            }
        };
        for(auto &f:funcs){
            emit(f.at);
            line(label("body",to_string(f.at))+":");
            if(!f.kind){branch(label("import",to_string(f.at)));pos+=8;}
        }
        emit(bytes.size());
        line(label("trap")+":");
        auto pair=[&](bool save,string reg,int n){
            line((save?"stp ":"ldp ")+reg+to_string(n)+", "+reg+to_string(n+1)+(save?", [sp, #-16]!":", [sp], #16"));
        };
        string status=windows?"%ecx":"%edi",baseReg=windows?"%rcx":"%rdi",argReg=windows?"%rdx":"%rsi";
        if(arm){
            line("stur w0, [x19, #-16]");line("ldur x9, [x19, #-8]");line("mov sp, x9");line("mov x0, #0");
            line(label("restore")+":");
            for(int r=14;r>=8;r-=2)pair(false,"d",r);
            for(int r=27;r>=19;r-=2)pair(false,"x",r);
            pair(false,"x",29);
        } else {
            line("movl "+status+", -16(%r15)");line("movq -8(%r15), %rsp");line("xorl %eax, %eax");
            line(label("restore")+":");
            for(string r:{"r15","r14","r13","r12","rdi","rsi","rbx","rbp"})line("popq %"+r);
        }
        line("ret");
        for(auto &f:funcs){
            unsigned n=f.words,space=(n*4+15)&~15u,home=windows?32:0;
            string at=to_string(f.at);
            bool wide=(f.result&255)==64;
            line(label(f.kind?"enter":"import",at)+":");
            if(arm){
                pair(true,"x",29);line("mov x29, sp");
                if(f.kind){
                    for(int r=19;r<=27;r+=2)pair(true,"x",r);
                    for(int r=8;r<=14;r+=2)pair(true,"d",r);
                    line("mov x19, x0");line("mov x9, sp");line("stur x9, [x19, #-8]");
                    if(limit){line("movz w28, #"+to_string(limit&65535));line("movk w28, #"+to_string(limit>>16)+", lsl #16");}
                    for(unsigned i=0;i<n;++i){
                        line("ldr w"+to_string(n<=6?i+3:9)+", [x1, #"+to_string(i*4)+"]");
                        if(n>6)line("str x9, [sp, #-16]!");
                    }
                    line("bl "+label("body",at));
                    if(wide){line("mov w0, w3");line("orr x0, x0, x4, lsl #32");}
                    line("b "+label("restore"));
                } else {
                    if(space)line("sub sp, sp, #"+to_string(space));
                    for(unsigned i=0;i<n;++i){
                        if(n>6)line("ldr w9, [x29, #"+to_string((n-i)*16)+"]");
                        line("str w"+to_string(n>6?9:i+3)+", [sp, #"+to_string(i*4)+"]");
                    }
                    line("mov x0, x19");line("mov x1, sp");line("bl "+label("invoke",at));
                    if(f.canFail()){line("ldur w9, [x19, #-16]");line("cbz w9, 1f");line("mov w0, w9");line("b "+label("trap"));line("1:");}
                    if(wide){line("mov w3, w0");line("lsr x4, x0, #32");}
                    line("mov sp, x29");pair(false,"x",29);
                    if(n>6)line("add sp, sp, #"+to_string(n*16));
                    line("ret");
                }
            } else if(f.kind){
                for(string r:{"rbp","rbx","rsi","rdi","r12","r13","r14","r15"})line("pushq %"+r);
                line("movq "+baseReg+", %r15");line("movq %rsp, -8(%r15)");
                for(unsigned i=0;i<n;++i){line("movl "+to_string(i*4)+"("+argReg+"), %eax");line("pushq %rax");}
                line("call "+label("body",at));
                if(wide){line("movl %eax, %eax");line("shlq $32, %rdx");line("orq %rdx, %rax");}
                line("jmp "+label("restore"));
            } else {
                line("pushq %rbp");line("movq %rsp, %rbp");line("andq $-16, %rsp");
                if(space+home)line("subq $"+to_string(space+home)+", %rsp");
                for(unsigned i=0;i<n;++i){
                    line("movl "+to_string(8*(n-i+1))+"(%rbp), %eax");
                    line("movl %eax, "+to_string(home+i*4)+"(%rsp)");
                }
                line("movq %r15, "+baseReg);line("leaq "+to_string(home)+"(%rsp), "+argReg);
                line("call "+label("invoke",at));
                if(f.canFail()){line("movl -16(%r15), "+status);line("testl "+status+", "+status);line("jnz "+label("trap"));}
                if(wide){line("movq %rax, %rdx");line("shrq $32, %rdx");line("movl %eax, %eax");}
                line("leave");line(n?"ret $"+to_string(8*n):"ret");
            }
        }
        return out+");\n";
    }

    string importWrapper(const Function &f) const {
        string id=to_string(f.at),args,before,after,amount;
        auto add=[&](string arg){if(!args.empty())args+=", ";args+=arg;};
        for(auto a:f.args){
            string i=to_string(a.index),n=to_string(a.index+1);
            if(!a.view()){
                before+=scalar(a.type,f.cpp)+" a"+i+"; __builtin_memcpy(&a"+i+",w+"+i+",sizeof(a"+i+"));\n";
                add("a"+i);
                continue;
            }
            string len="(w["+n+"]-w["+i+"])",ptr="(base+w["+i+"])";
            if(a.unit()==4){
                // A Jalium word buffer can follow a byte buffer. Align it
                // for the foreign call and copy back only editable views.
                string odd="(w["+i+"]&3)";
                amount+="+("+odd+"?"+len+":0)";
                before+="uint32_t *p"+i+"=(uint32_t*)(void*)("+odd+"?scratch+used:"+ptr+");\n"
                    "if"+odd+"{__builtin_memcpy(p"+i+","+ptr+","+len+");used+="+len+";}\n";
                if(a.edit())after+="if"+odd+" __builtin_memcpy("+ptr+",p"+i+","+len+");\n";
                ptr="p"+i;
            }
            add(ptr);add(len+"/"+to_string(a.unit()));
        }
        string cleanup=amount.empty()?"":"if(amount) free(scratch);\n";
        if(!amount.empty())before="__SIZE_TYPE__ used=0,amount=(__SIZE_TYPE__)0"+amount+";\n"
            "uint8_t *scratch=amount?(uint8_t*)calloc(1,amount):base;\n"
            "if(!scratch){uint32_t status=12;__builtin_memcpy(base-16,&status,4);return 0;}\n"+before;
        string call=(f.cpp?"::"+f.name:"native_"+id)+"("+args+");\n";
        if(f.result)call=scalar(f.result,f.cpp)+" value="+call+(f.result==1?"value=!!value;\n":"")+
            "__builtin_memcpy(&bits,&value,sizeof(value));\n";
        if(f.cpp)call="try{"+call+"}catch(...){"+cleanup+
            "uint32_t status=72;__builtin_memcpy(base-16,&status,4);return 0;}\n";
        string decl=f.cpp?f.declaration():"extern "+scalar(f.result)+" native_"+id+
            "("+f.params()+") __asm__(\""+symbol(f.name)+"\");\n";
        return decl+"static uint64_t invoke_"+id+"(uint8_t*,const uint32_t*) __asm__(\""+label("invoke",id)+
            "\") __attribute__((used,noinline));\nstatic uint64_t invoke_"+id+
            "(uint8_t *base,const uint32_t *w){uint64_t bits=0;\n"+before+call+after+cleanup+"return bits;\n}\n";
    }
    string exportWrapper(const Function &f) const {
        bool entry=f.kind==2;
        string id=to_string(f.at),ret=entry?"int":scalar(f.result),setup,before,after;
        auto fail=[&](string n){return entry?"return "+n+";":"{jal_status="+n+";return 0;}";};
        if(literals.size())before="__builtin_memcpy(base+"+to_string(base)+",jal_literals,sizeof(jal_literals));\n";
        for(auto a:f.args){
            string i=to_string(a.index),n=to_string(a.index+1);
            if(!a.view()){
                if(a.type==1)before+="w["+i+"]=!!a"+i+";\n";
                else before+="__builtin_memcpy(w+"+i+",&a"+i+",sizeof(a"+i+"));\n";
                continue;
            }
            if(setup.empty())setup="uint64_t size="+to_string(size)+";\n";
            string mask=to_string(a.unit()-1);
            setup+="if(!a"+i+" && n"+i+")"+fail("22")+"\nsize=(size+"+mask+")&~"+mask+"ULL;\n"
                "uint64_t len"+i+"=(uint64_t)n"+i+"*"+to_string(a.unit())+";\n"
                "w["+i+"]=(uint32_t)size;size+=len"+i+";\n"
                "if(size>"+to_string(1610612736+literals.size())+")"+fail("71")+"\nw["+n+"]=(uint32_t)size;\n";
            for(auto earlier:f.args) {
                if(earlier.index>=a.index)break;
                if(!earlier.view() || (!a.edit()&&!earlier.edit()))continue;
                string j=to_string(earlier.index);
                setup+="if(n"+i+" && n"+j+" && ((__UINTPTR_TYPE__)a"+i+"-(__UINTPTR_TYPE__)a"+j+"<len"+j+
                    " || (__UINTPTR_TYPE__)a"+j+"-(__UINTPTR_TYPE__)a"+i+"<len"+i+"))"+fail("22")+"\n";
            }
            before+="if(n"+i+")__builtin_memcpy(base+w["+i+"],a"+i+",len"+i+");\n";
            if(a.edit())after+="if(!status && n"+i+")__builtin_memcpy(a"+i+",base+w["+i+"],len"+i+");\n";
        }
        bool heap=!setup.empty() || size>2048;
        string alloc=heap?"uint8_t *arena=(uint8_t*)calloc(1,16+"+(setup.empty()?to_string(size):"size")+
            ");if(!arena)"+fail("12"):string(cpp?"alignas":"_Alignas")+"(16) uint8_t arena["+to_string(size+16)+"]={0};";
        string decl=entry?"int main(void)":"PUBLIC "+ret+" public_"+id+"("+f.params()+")";
        string proto=entry?"":decl+" __asm__(\""+symbol(f.name)+"\");\n";
        return "extern uint64_t enter_"+id+"(uint8_t*,const uint32_t*) __asm__(\""+label("enter",id)+"\");\n"+
            proto+decl+"{\nuint32_t w["+to_string(std::max(1u,f.words))+"]={0};\n"+setup+alloc+
            "\nuint8_t *base=arena+16;\n"+before+"uint64_t bits=enter_"+id+"(base,w);\n"
            "uint32_t status;__builtin_memcpy(&status,arena,4);\n"+after+(heap?"free(arena);\n":"")+
            (entry?"if(status)return (int)status;\n":"jal_status=status;\n")+
            ret+" value;__builtin_memcpy(&value,&bits,sizeof(value));return value;\n}\n";
    }
    string adapter() const {
        string out=string("#if !defined(")+(arm?"__aarch64__":"__x86_64__")+") || !defined("+
            (windows?"_WIN32":mac?"__APPLE__":"__linux__")+") || __SIZEOF_POINTER__ != 8 || __BYTE_ORDER__ != __ORDER_LITTLE_ENDIAN__\n"
            "#error The C toolchain does not match the Jalium target\n#endif\n";
        for(string bits:{"8","16","32","64"}){
            out+="typedef __UINT"+bits+"_TYPE__ uint"+bits+"_t;\n";
            out+="typedef __INT"+bits+"_TYPE__ int"+bits+"_t;\n";
        }
        if(cpp)out+="extern \"C\" {\n";
        out+="extern void *calloc(__SIZE_TYPE__,__SIZE_TYPE__);\nextern void free(void*);\n";
        out+=windows?"#define PUBLIC __declspec(dllexport)\n":"#define PUBLIC __attribute__((visibility(\"default\")))\n";
        if(exports) {
            out+=cpp?"static thread_local ":"static _Thread_local ";
            out+="uint32_t jal_status;\nPUBLIC uint32_t jal_last_status(void){return jal_status;}\n";
        }
        if(!literals.empty()){
            out+="static const uint8_t jal_literals[]={";
            for(uint8_t c:literals)out+=to_string(c)+",";
            out+="};\n";
        }
        out+=assembly();
        for(auto &f:funcs)if(f.kind!=2)out+=f.kind?exportWrapper(f):importWrapper(f);
        if(cpp)out+="}\n";
        for(auto &f:funcs)if(f.kind==2)out+=exportWrapper(f);
        return out;
    }
};

struct Options {
    bool shared=false,object=false,cxx=false;
    Path header;
    vector<Path> links;
    unsigned option(const Driver &d,unsigned i) {
        auto key=d.argument(i);
        if(key=="--ffi")return 1;
        if(key=="--shared")shared=true;
        else if(key=="--object")object=true;
        else if(key=="--cxx")cxx=true;
        else {
            auto value=d.argument(i+1);
            if(value.empty())problem(64,"empty input for "+key);
            auto path=fs::absolute(fs::u8path(value));
            if(key=="--header" && header.empty())header=path;
            else if(key=="--link"){
                if(!fs::is_regular_file(path))problem(66,"expected a link input: "+value);
                auto ext=path.extension();
                if(ext==".cpp"||ext==".cc"||ext==".cxx"||ext==".C"||ext==".c++")cxx=true;
                links.push_back(path);
            } else problem(64,"unexpected option "+key);
            return 2;
        }
        return 1;
    }
    void validate(char goal,const Path &dest) const {
        if("mdalwv"sv.find(goal)==string_view::npos)problem(64,"C ABI requires a desktop target");
        if(object && (shared||!links.empty()))problem(64,"--object cannot use --shared or --link");
        if(!dest.empty() && !header.empty() && pathKey(header)==pathKey(dest))problem(64,"use separate output and header paths");
        for(auto &path:{dest,header})if(!path.empty()){
            if(linkPath(path) || fs::exists(path))problem(73,"destination exists: "+textPath(path));
            if(!fs::is_directory(fs::absolute(path).parent_path()))problem(73,"missing output directory: "+textPath(path));
        }
    }
    int link(Driver &d,char goal,Path dest,bool release,unsigned first) const {
        Module m(d.image,packages::targetName(goal));
        if(shared && m.main)problem(65,"a shared library must omit main");
        if(!object && !shared && !m.main)problem(65,"expected main or --shared/--object");
        static const std::map<char,string> triples={
            {'m',"arm64-apple-macos11"},{'d',"x86_64-apple-macos11"},
            {'a',"aarch64-linux-gnu"},{'l',"x86_64-linux-gnu"},
            {'w',"x86_64-pc-windows-msvc"},{'v',"aarch64-pc-windows-msvc"}};
        bool cpp=cxx||m.cpp,cross=goal!=nativeTarget();
        const char *overrideName=std::getenv(cpp?"CXX":"CC");
        string compiler=overrideName&&*overrideName?overrideName:
            (cross||m.windows?(cpp?"clang++":"clang"):(cpp?"c++":"cc"));
        vector<string> flags={release?"-O2":"-O0"};
        if(cross && compiler.find("clang")!=string::npos)flags.push_back("--target="+triples.at(goal));
        if(!m.windows)flags.push_back("-fPIC");
        if(object)flags.push_back("-c");
        if(!dest.empty())dest=fs::absolute(dest);
        if(shared) {
            flags.push_back(m.mac?"-dynamiclib":"-shared");
            if(m.mac)flags.insert(flags.end(),{"-Xlinker","-install_name","-Xlinker",textPath(dest)});
            else if(!m.windows)flags.push_back("-Wl,-z,defs");
        }
        flags.insert(flags.end(),{"-x",m.cpp?"c++":"c","-"});
        for(auto &p:links)flags.insert(flags.end(),{"-x",p.extension()==".c"?"c":"none",textPath(p)});
        publishing::Staging stage(first?fs::temp_directory_path():dest.parent_path());
        auto product=stage.path/(first?Path(m.windows?"app.exe":"app"):dest.filename());
        flags.insert(flags.end(),{"-o",textPath(product)});
        Path tool=fs::u8path(compiler);
#ifdef _WIN32
        if(!tool.has_parent_path()){
            std::wstring path(32768,L'\0');
            auto count=SearchPathW(_wgetenv(L"PATH"),tool.c_str(),L".exe",DWORD(path.size()),path.data(),nullptr);
            if(!count || count>=path.size())problem(69,"missing C/C++ toolchain: "+compiler);
            path.resize(count);tool=path;
        }
#endif
        auto source=m.adapter();
        Transport proc(tool,flags);
        bool sent=proc.send(source,{});
        proc.finish();
        string diagnostics;
        proc.drain(diagnostics);
        int status=proc.child.wait();
        if(!diagnostics.empty())std::fwrite(diagnostics.data(),1,diagnostics.size(),stderr);
        if(status || !sent || !fs::is_regular_file(product))problem(69,"native link failed with "+compiler);
        if(first) {
#ifdef _WIN32
            return Child(product,Transport::arguments(vector<string>(d.argv+first,d.argv+d.argc))).wait();
#else
            vector<char*> args{const_cast<char*>(product.c_str())};
            args.insert(args.end(),d.argv+first,d.argv+d.argc);
            args.push_back(nullptr);
            Child child;
            int error=posix_spawn(&child.pid,args.front(),nullptr,nullptr,args.data(),environ);
            if(error){child.pid=-1;problem(69,std::strerror(error));}
            return child.wait();
#endif
        }
        // Publish only after the compiler has finished. Link into a free
        // destination without replacing a file created during compilation.
        std::error_code ec;
        fs::create_hard_link(product,dest,ec);
        if(ec)problem(73,"cannot create "+textPath(dest)+": "+ec.message());
        try {
            if(!header.empty())writeExclusive(header,m.header());
        } catch(...) {
            if(fs::equivalent(product,dest,ec))fs::remove(dest,ec);
            throw;
        }
        return 0;
    }
};
} // namespace interop
