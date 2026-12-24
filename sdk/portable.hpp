// Portable IR v1. Library bodies are bound expression/statement trees.
// Slot numbers replace local names. Arithmetic and control flow have no
// backend-specific branch addresses, registers, or Wasm block depths.
namespace packages::ir {
enum class Op : uint32_t {
    Unit=1, Module, Formal, Record, Field, Function, Parameter, Constant, Import,
    Global, Local, Integer, Boolean, Unary, Binary, Call, Select, Index, Slice, Edit, Try,
    Block, Bind, Store, Return, Guard, When, Each, Do, Fail, Stop, Next, Print, Write, Type, Instance
};
constexpr const char *operators[]={
    "or","and","|","^","&","==","!=","<",">","<=",">=","<<",">>",
    "+","-","+%","-%","*","/","%","*%"
};
constexpr unsigned precedence[]={1,2,3,4,5,6,6,7,7,7,7,8,8,9,9,9,9,10,10,10,10};
constexpr unsigned operatorCount=sizeof(operators)/sizeof(*operators);
static_assert(operatorCount==sizeof(precedence)/sizeof(*precedence));
struct Node {
    Op op;
    uint32_t value;
    std::string name;
    std::vector<Node> args;
    explicit Node(Op code,uint32_t n=0,std::string symbol={}):op(code),value(n),name(std::move(symbol)) {}
    void add(Node child) { args.push_back(std::move(child)); }
    void write(Writer &w,unsigned depth=0) const {
        if (depth>96) invalid("portable expression nesting limit");
        w.word(unsigned(op)); w.word(value); w.bytes(name); w.word(unsigned(args.size()));
        for (const auto &arg:args) arg.write(w,depth+1);
    }
    static Node read(Reader &r,unsigned &remaining,unsigned depth=0) {
        if (depth>96 || !remaining) invalid("portable IR limit");
        --remaining;
        auto op=Op(r.word());
        auto n=r.word();
        auto symbol=r.bytes(127);
        if (!symbol.empty() && !identifier(symbol)) invalid("invalid IR symbol");
        Node node(op,n,std::move(symbol));
        auto count=r.count();
        for (unsigned i=0;i<count;i++) node.add(read(r,remaining,depth+1));
        return node;
    }
};

// Parse the portable module subset. There is no fallback to storing
// tokens or source when a declaration is outside this format.
struct Parser {
    std::string_view input,token;
    unsigned line=1,depth=0;
    std::vector<std::string> locals;
    std::string file;
    explicit Parser(const std::string &path,std::string_view s):input(s),file(path) {
        if (input.substr(0,3)=="\xef\xbb\xbf") input.remove_prefix(3);
        advance();
    }
    [[noreturn]] void fail(const std::string &why) const {
        invalid(file+":"+std::to_string(line)+": portable IR: "+why);
    }
    struct Depth {
        Parser &p;
        explicit Depth(Parser &parser):p(parser) { if (++p.depth>80) p.fail("nesting limit"); }
        ~Depth() { --p.depth; }
    };
    void advance() {
        while (!input.empty()) {
            if (input.substr(0,2)=="//") {
                input.remove_prefix(std::min(input.find('\n'),input.size()));
            } else if (input[0]==' ' || input[0]=='\r' || input[0]=='\n' || input[0]=='\t') {
                if (input[0]=='\n') ++line;
                input.remove_prefix(1);
            } else break;
        }
        if (input.empty()) { token={}; return; }
        auto word=[](unsigned char c){return (c>='0'&&c<='9') || (c>='a'&&c<='z') ||
            (c>='A'&&c<='Z') || c=='_';};
        size_t n=1;
        if (word(input[0])) {
            while (n<input.size() && word(input[n])) ++n;
        } else {
            for (auto op:{"==","!=","<=",">=","<<",">>","+%","-%","*%","=>","->",":=",".."})
                if (input.substr(0,2)==op) { n=2; break; }
        }
        token=input.substr(0,n);
        input.remove_prefix(n);
    }
    bool accept(std::string_view s) {
        if (token!=s) return false;
        advance(); return true;
    }
    void need(const char *s) {
        if (!accept(s)) fail(std::string("expected '")+s+"', got '"+std::string(token)+"'");
    }
    std::string symbol() {
        std::string s(token);
        if (!identifier(s)) fail("expected identifier, got '"+s+"'");
        advance(); return s;
    }
    unsigned bind(const std::string &s) {
        if (std::find(locals.begin(),locals.end(),s)!=locals.end()) fail("duplicate local "+s);
        if (locals.size()>=1024) fail("local limit");
        locals.push_back(s);
        return unsigned(locals.size()-1);
    }
    Node atom() {
        if (accept("(")) { auto n=expression(); need(")"); return n; }
        if (accept("true")) return Node(Op::Boolean,1);
        if (accept("false")) return Node(Op::Boolean,0);
        if (!token.empty() && token[0]>='0' && token[0]<='9') {
            std::string s(token);
            s.erase(std::remove(s.begin(),s.end(),'_'),s.end());
            bool hex=s.substr(0,2)=="0x";
            uint32_t value=0;
            auto end=s.data()+s.size();
            auto result=std::from_chars(s.data()+(hex?2:0),end,value,hex?16:10);
            if (result.ec!=std::errc{} || result.ptr!=end) fail("expected a u32 constant");
            advance(); return Node(Op::Integer,value);
        }
        auto s=symbol();
        auto it=std::find(locals.begin(),locals.end(),s);
        if (it!=locals.end()) return Node(Op::Local,unsigned(it-locals.begin()));
        return Node(Op::Global,0,s);
    }
    Node expression(unsigned min=1) {
        Depth guard(*this);
        Node n(Op::Unary);
        if (accept("edit")) { n.op=Op::Edit; n.add(expression(11)); }
        else if (accept("!")) n.add(expression(11));
        else if (accept("-")) { n.value=1; n.add(expression(11)); }
        else n=atom();
        for (unsigned chain=0;;++chain) {
            if (chain>80) fail("expression limit");
            if (accept(".")) {
                Node use(Op::Select,0,symbol()); use.add(std::move(n)); n=std::move(use);
            } else if (accept("(")) {
                Node call(Op::Call);
                call.add(std::move(n));
                if (!accept(")")) {
                    do { call.add(expression()); } while (accept(","));
                    need(")");
                }
                n=std::move(call);
            } else if (accept("[")) {
                Node load(Op::Index);
                load.add(std::move(n)); load.add(expression());
                if (accept("..")) { load.op=Op::Slice; load.add(expression()); }
                need("]"); n=std::move(load);
            } else if (accept("?")) {
                Node wrap(Op::Try); wrap.add(std::move(n)); n=std::move(wrap);
            } else {
                unsigned i=0;
                while (i<operatorCount && token!=operators[i]) ++i;
                if (i==operatorCount || precedence[i]<min) break;
                advance();
                Node op(Op::Binary,i); op.add(std::move(n));
                op.add(expression(precedence[i]+1)); n=std::move(op);
            }
        }
        return n;
    }
    Node block() {
        Depth guard(*this);
        need("{");
        auto base=locals.size();
        Node body(Op::Block);
        while (!accept("}")) body.add(statement());
        locals.resize(base);
        return body;
    }
    Node statement() {
        Depth nesting(*this);
        if (token=="{") return block();
        if (accept("when")) {
            Node n(Op::When); n.add(expression()); n.add(block());
            if (accept("else")) n.add(block());
            return n;
        }
        if (accept("each")) {
            auto var=symbol();
            Node n(Op::Each);
            if (accept("in")) { n.add(expression()); need(".."); }
            else need("<");
            n.add(expression());
            n.value=bind(var);
            n.add(block());
            locals.pop_back();
            return n;
        }
        for (const auto &pair:{std::pair{"do",Op::Do},{"fail",Op::Fail},{"stop",Op::Stop},
                              {"next",Op::Next},{"print",Op::Print},{"write",Op::Write}}) {
            if (!accept(pair.first)) continue;
            Node n(pair.second);
            do { n.add(expression()); } while (n.op==Op::Next && accept(","));
            need(";"); return n;
        }
        auto first=expression();
        if (accept("=>")) {
            Node n(Op::Guard); n.add(std::move(first)); n.add(statement()); return n;
        }
        if (first.op==Op::Global && (token=="=" || token==":=")) {
            Node n(Op::Bind,token==":="?1:0);
            advance();
            n.add(expression()); need(";");
            n.value|=bind(first.name)<<1;
            return n;
        }
        Node n(Op::Return);
        n.add(std::move(first));
        if (accept("->")) { n.op=Op::Store; n.add(expression()); }
        need(";"); return n;
    }
    Node type() {
        bool view=accept("[");
        Node t(Op::Type,view,symbol());
        if (accept(".")) t.add(Node(Op::Global,0,symbol()));
        if (view) need("]");
        return t;
    }
    Node declaration() {
        if (accept("use")) {
            Node n(Op::Import,0,symbol());
            if (accept("[")) {
                n.op=Op::Instance;
                do { n.add(type()); } while (accept(","));
                need("]"); need("as");
                n.add(Node(Op::Global,0,symbol()));
                need(";"); return n;
            }
            while (accept(".")) n.add(Node(Op::Global,0,symbol()));
            if (accept("as")) { n.value=1; n.add(Node(Op::Global,0,symbol())); }
            need(";"); return n;
        }
        if (accept("record")) {
            Node r(Op::Record,0,symbol());
            need("(");
            do {
                Node f(Op::Field,0,symbol());
                if (accept(":")) f.add(type());
                r.add(std::move(f));
            } while (accept(","));
            need(")"); need(";"); return r;
        }
        if (accept("module")) {
            Node m(Op::Module,0,symbol());
            if (accept("[")) {
                do { m.add(Node(Op::Formal,0,symbol())); ++m.value; } while (accept(","));
                need("]");
            }
            need("{");
            while (!accept("}")) {
                if (token=="module") fail("nested module");
                m.add(declaration());
            }
            accept(";"); return m;
        }
        auto name=symbol();
        if (name=="main" || name=="extern" || name=="export") fail("expected a pure library declaration");
        if (accept("=")) {
            Node c(Op::Constant,0,name); c.add(expression()); need(";"); return c;
        }
        Node fn(Op::Function,0,name);
        need("(");
        if (!accept(")")) {
            do {
                Node a(Op::Parameter,accept("edit"));
                bind(symbol());
                if (accept(":")) a.add(type());
                fn.add(std::move(a));
            } while (accept(","));
            need(")");
        }
        if (accept("?")) fn.value|=1;
        if (accept("pure")) fn.value|=4;
        if (accept("noalloc")) fn.value|=2;
        need("=");
        if (token=="{") fn.add(block());
        else { fn.add(expression()); need(";"); }
        locals.clear();
        return fn;
    }
    Node parse() {
        Node unit(Op::Unit);
        while (!token.empty()) unit.add(declaration());
        return unit;
    }
};

// Keep the compiler's existing type checker and specializer as the only
// authority on concrete instantiations. Re-emit compiler input in memory,
// never a file. Reject malformed trees before passing them to the driver.
struct Compiled {
    std::vector<std::string> units;
    std::string api;
};
struct Lower {
    std::string out,api;
    unsigned slots=0;
    static void require(bool ok) { if (!ok) invalid("invalid portable IR"); }
    static std::string slot(unsigned n) { return "__jp"+std::to_string(n); }
    static void shape(const Node &n,size_t count,bool named=false,unsigned maxValue=0) {
        require(n.args.size()==count && n.name.empty()!=named && n.value<=maxValue);
        if (named && n.name.substr(0,4)=="__jp") invalid("reserved portable symbol "+n.name);
    }
    static std::string name(const Node &n,Op op=Op::Global) {
        require(n.op==op); shape(n,0,true); return n.name;
    }
    void values(const Node &n,size_t first=0) {
        for (size_t i=first;i<n.args.size();i++) {
            if (i!=first) out+=",";
            expr(n.args[i]);
        }
    }
    void expr(const Node &n) {
        auto &a=n.args;
        switch (n.op) {
        case Op::Global: out+=name(n); break;
        case Op::Local: shape(n,0,false,1023); require(n.value<slots); out+=slot(n.value); break;
        case Op::Integer: shape(n,0,false,UINT32_MAX); out+=std::to_string(n.value); break;
        case Op::Boolean: shape(n,0,false,1); out+=n.value?"true":"false"; break;
        case Op::Unary: shape(n,1,false,1); out+=n.value?"-":"!"; expr(a[0]); break;
        case Op::Binary:
            shape(n,2,false,operatorCount-1); out+="("; expr(a[0]);
            out+=" "; out+=operators[n.value]; out+=" "; expr(a[1]); out+=")"; break;
        case Op::Call:
            shape(n,a.size()); require(!a.empty()); expr(a[0]); out+="("; values(n,1); out+=")"; break;
        case Op::Select: shape(n,1,true); expr(a[0]); out+="."+n.name; break;
        case Op::Index: case Op::Slice:
            shape(n,n.op==Op::Slice?3:2); expr(a[0]); out+="["; expr(a[1]);
            if (a.size()==3) { out+=".."; expr(a[2]); }
            out+="]"; break;
        case Op::Edit: shape(n,1); out+="edit "; expr(a[0]); break;
        case Op::Try: shape(n,1); expr(a[0]); out+="?"; break;
        default: invalid("expected expression in portable IR");
        }
    }
    void block(const Node &n) {
        require(n.op==Op::Block); shape(n,n.args.size());
        auto base=slots;
        out+="{\n";
        for (auto &s:n.args) statement(s);
        out+="}\n";
        slots=base;
    }
    void statement(const Node &n) {
        auto &a=n.args;
        switch (n.op) {
        case Op::Block: block(n); return;
        case Op::Bind:
            shape(n,1,false,2047); require((n.value>>1)==slots);
            out+=slot(slots); out+=n.value&1?" := ":" = "; expr(a[0]); ++slots; break;
        case Op::Store: shape(n,2); expr(a[0]); out+=" -> "; expr(a[1]); break;
        case Op::Guard: shape(n,2); expr(a[0]); out+=" => "; statement(a[1]); return;
        case Op::When:
            shape(n,a.size()); require(a.size()==2 || a.size()==3);
            out+="when "; expr(a[0]); block(a[1]);
            if (a.size()==3) { out+="else "; block(a[2]); }
            return;
        case Op::Each:
            shape(n,a.size(),false,1023);
            require(n.value==slots && (a.size()==2 || a.size()==3));
            out+="each "+slot(slots);
            if (a.size()==3) { out+=" in "; expr(a[0]); out+=".."; }
            else out+=" < ";
            expr(a[a.size()-2]); ++slots; block(a.back()); --slots; return;
        case Op::Return: shape(n,1); expr(a[0]); break;
        case Op::Do: case Op::Fail: case Op::Stop: case Op::Next: case Op::Print: case Op::Write:
            shape(n,n.op==Op::Next?a.size():1); require(!a.empty());
            out+=n.op==Op::Do?"do ":n.op==Op::Fail?"fail ":n.op==Op::Stop?"stop ":
                n.op==Op::Next?"next ":n.op==Op::Print?"print ":"write ";
            values(n); break;
        default: invalid("expected statement in portable IR");
        }
        out+=";\n";
    }
    static std::string typeText(const Node &t) {
        require(t.op==Op::Type && t.args.size()<=1);
        shape(t,t.args.size(),true,1);
        auto s=t.name;
        if (!t.args.empty()) s+="."+name(t.args[0]);
        return t.value?"["+s+"]":s;
    }
    static std::string type(const Node &n) {
        if (n.args.empty()) return {};
        require(n.args.size()==1);
        return ":"+typeText(n.args[0]);
    }
    void publish(const std::string &s) { api+=s; out+=s; }
    void declaration(const Node &n,bool top) {
        auto &a=n.args;
        switch (n.op) {
        case Op::Module:
            require(top && n.value<=a.size()); shape(n,a.size(),true,1024);
            publish("module "+n.name);
            for (size_t i=0;i<n.value;i++) publish((i?",":"[")+name(a[i],Op::Formal));
            publish(n.value?"] {\n":" {\n");
            for (size_t i=n.value;i<a.size();i++) declaration(a[i],false);
            publish("}\n"); break;
        case Op::Instance:
            shape(n,a.size(),true); require(top && a.size()>=2 && a.size()<=128);
            publish("use "+n.name+"[");
            for (size_t i=0;i+1<a.size();i++) publish((i?",":"")+typeText(a[i]));
            publish("] as "+name(a.back())+";\n"); break;
        case Op::Import:
            shape(n,a.size(),true,1); require(a.size()>=n.value);
            out+="use "+n.name;
            for (size_t i=0;i<a.size();i++)
                out+=(n.value && i+1==a.size()?" as ":".")+name(a[i]);
            out+=";\n"; break;
        case Op::Record:
            shape(n,a.size(),true); require(!a.empty()); publish("record "+n.name+"(");
            for (size_t i=0;i<a.size();i++) {
                auto &f=a[i];
                require(f.op==Op::Field); shape(f,f.args.size(),true);
                publish((i?",":"")+f.name+type(f));
            }
            publish(");\n"); break;
        case Op::Constant:
            shape(n,1,true); api+="const "+n.name+"\n";
            out+=n.name+" = "; expr(a[0]); out+=";\n"; break;
        case Op::Function:
            shape(n,a.size(),true,7); require(!a.empty() && a.size()<=1025);
            publish(n.name+"(");
            for (size_t i=0;i+1<a.size();i++) {
                auto &p=a[i];
                require(p.op==Op::Parameter); shape(p,p.args.size(),false,1);
                if (i) publish(",");
                if (p.value) publish("edit ");
                auto t=type(p);
                api+="arg"+std::to_string(i)+t;
                out+=slot(slots++)+t;
            }
            publish(")");
            if (n.value&1) publish("?");
            if (n.value&4) publish(" pure");
            if (n.value&2) publish(" noalloc");
            api+="\n"; out+=" = ";
            // A block in Jalium introduces a loop and an explicit return.
            // Keep expression bodies as such even on the Wasm backend.
            if (a.back().op==Op::Block) block(a.back());
            else { expr(a.back()); out+=";\n"; }
            slots=0; break;
        default: invalid("expected declaration in portable IR");
        }
    }
};
Compiled lower(std::string_view bytes) {
    Reader r{bytes};
    if (r.take(4)!="JIR1") invalid("incompatible portable IR version");
    auto count=r.count();
    Compiled result;
    unsigned remaining=250000;
    size_t total=0;
    for (unsigned i=0;i<count;i++) {
        Node unit=Node::read(r,remaining);
        Lower l;
        l.require(unit.op==Op::Unit); l.shape(unit,unit.args.size());
        for (auto &n:unit.args) l.declaration(n,true);
        total+=l.out.size()+1;
        if (total>maxSource) invalid("portable implementation too large");
        result.units.push_back(std::move(l.out));
        result.api+=l.api;
    }
    r.finish();
    if (result.api.empty()) invalid("empty portable interface");
    return result;
}
std::string compile(const std::vector<std::pair<std::string,std::string_view>> &files) {
    Writer w;
    w.data="JIR1";
    w.word(unsigned(files.size()));
    for (auto &f:files) Parser(f.first,f.second).parse().write(w);
    return std::move(w.data);
}
} // namespace packages::ir
