// Stable releases only, matching JPK1 package identities. Convert numeric
// fields once, so that 1.10 sorts after 1.9 on every host.
namespace packages {
using Version=std::array<uint32_t,3>;
void packageName(const std::string &name) {
    if (name.size()>127 || name.find('.')==name.npos) invalid("expected publisher.package");
    size_t start=0;
    for (;;) {
        auto end=name.find('.',start);
        if (!identifier(name.substr(start,end-start))) invalid("invalid package name: "+name);
        if (end==name.npos) break;
        start=end+1;
    }
}
Version numeric(std::string_view text,unsigned &count) {
    Version v{};
    count=0;
    for (;;) {
        auto dot=text.find('.');
        auto word=text.substr(0,dot);
        if (count==3) invalid("too many version components");
        if (dot==text.npos && (word=="x" || word=="X" || word=="*")) return v;
        if (word.empty() || word.size()>9 || (word.size()>1 && word[0]=='0') ||
            word.find_first_not_of("0123456789")!=word.npos)
            invalid("invalid numeric version component: "+std::string(word));
        auto result=std::from_chars(word.data(),word.data()+word.size(),v[count++]);
        if (result.ec!=std::errc{}) invalid("invalid version");
        if (dot==text.npos) return v;
        text.remove_prefix(dot+1);
    }
}
Version exact(const std::string &text) {
    unsigned count;
    Version v=numeric(text,count);
    if (count!=3) invalid("expected exact package version major.minor.patch: "+text);
    return v;
}
struct Range {
    Version lo{},hi{1000000000,0,0}; // inclusive lower, exclusive upper
    explicit Range(const std::string &text) {
        if (text.empty() || text.size()>128) invalid("invalid version range");
        std::string_view rest(text);
        unsigned terms=0;
        while (!rest.empty()) {
            auto end=rest.find_first_of(" ,");
            auto term=rest.substr(0,end);
            if (term.empty()) invalid("invalid version range: "+text);
            std::string_view op;
            for (auto prefix:{">="sv,"<="sv,">"sv,"<"sv,"="sv,"^"sv,"~"sv}) {
                if (term.substr(0,prefix.size())==prefix) {
                    op=prefix; term.remove_prefix(op.size()); break;
                }
            }
            unsigned n;
            auto v=numeric(term,n);
            if (n!=3 && !op.empty()) invalid("expected a full version after "+std::string(op));
            auto next=v;
            ++next[2];
            if (op=="<") hi=std::min(hi,v);
            else if (op=="<=") hi=std::min(hi,next);
            else if (op==">") lo=std::max(lo,next);
            else {
                lo=std::max(lo,v);
                if (op!=">=" && n) {
                    unsigned component=n-1;
                    if (op=="~") component=1;
                    if (op=="^") component=v[0]?0:v[1]?1:2;
                    auto upper=v;
                    ++upper[component];
                    for (unsigned i=component+1;i<3;i++) upper[i]=0;
                    hi=std::min(hi,upper);
                }
            }
            ++terms;
            if (end==rest.npos) break;
            rest.remove_prefix(end+1);
            while (!rest.empty() && rest.front()==' ') rest.remove_prefix(1);
            if (rest.empty()) invalid("invalid version range: "+text);
        }
        if (!terms || lo>=hi) invalid("empty version range: "+text);
    }
    bool contains(const Version &v) const { return v>=lo && v<hi; }
};
} // namespace packages
