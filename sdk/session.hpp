// Native transport for the same @ / P / + protocol as web/session.mjs.
// A session belongs to a single application. An edit never crosses a unit
// separator, even when two neighbouring files changed in a single pass.
struct Session {
    Transport pipe;
    std::vector<std::string> paths;
    std::string prior;
    explicit Session(const Path &compiler):pipe(compiler) {}
    static void number(std::string &frame,size_t n) {
        for (unsigned i=0;i<4;++i) frame.push_back(char(n>>(8*i)));
    }
    static unsigned word(const char *p) {
        uint32_t n;
        std::memcpy(&n,p,4);
        return n;
    }
    bool editFile(std::string &frame,std::string_view &data) const {
        size_t at=0,last=prior.size(),end=data.size();
        while (at<last && at<end && prior[at]==data[at]) ++at;
        while (at<last && at<end && prior[last-1]==data[end-1]) { --last; --end; }
        if (prior.find('\x1e',at)<last || data.find('\x1e',at)<end) return false;
        data=data.substr(at,end-at);
        frame+='+';
        number(frame,at);
        number(frame,last-at);
        number(frame,data.size());
        return true;
    }
    void exact(char *p,size_t size) {
        while (size) {
            auto n=pipe.receive(p,size);
            if (!n) problem(74,"incomplete session response");
            p+=n;
            size-=n;
        }
    }
    int request(const std::string &package,std::string_view selector,
                const std::vector<std::string> &files,const std::string &source,std::string &image) {
        std::string frame;
        if (paths.empty()) frame+='@';
        frame+=package;
        std::string_view bytes=source;
        bool edit=paths==files && editFile(frame,bytes);
        if (!edit) {
            frame+=selector;
            number(frame,bytes.size());
        }
        bool sent=pipe.send(frame,bytes);
        char header[14];
        if (!pipe.receive(header,1)) problem(74,"compiler session stopped");
        if (header[0]!='@') {
            image.push_back(header[0]);
            pipe.finish();
            pipe.drain(image);
            return pipe.child.wait();
        }
        exact(header+1,13);
        unsigned size=word(header+1);
        if (!sent || size>maxImage) problem(74,"invalid compiler session response");
        image.resize(size);
        exact(image.data(),size);
        std::fprintf(stderr,"%s %zu files, reused %u/%u functions\n",edit?"editFile":"full",
                     files.size(),word(header+9),word(header+5));
        prior=source;
        paths=files;
        return 0;
    }
};
