#pragma once
// The CLI owns the trusted component digests. SDK.json is descriptive only.
// A pack never supplies a destination path, URL, command or checksum to trust.
namespace publishing {
struct Component { const char *id; size_t bytes; const char *sha; };
#include "sdk-pins.inc"

bool matches(const Component &pin,string_view data) {
    return data.size()==pin.bytes && hex(digest(data))==pin.sha;
}
Path componentPath(const Component &pin) {
    auto dir=stateDir()/"components"/sdkVersion;
    require(!linkPath(dir.parent_path()) && !linkPath(dir),"linked SDK component directory");
    return dir/(string(pin.id)+".jalpack");
}
string readPack(const Path &file,size_t limit) {
    require(!linkPath(file) && fs::is_regular_file(file),"missing or linked SDK file: "+textPath(file));
    return contents(file,limit);
}
bool bundled(string_view data) {
    bool full=data.size()==pins[0].bytes+pins[1].bytes+pins[2].bytes;
    require(full || data.size()==pins[0].bytes,"truncated or unknown SDK layout");
    size_t offset=0;
    for (auto &p:pins) {
        require(matches(p,data.substr(offset,p.bytes)),string("damaged ")+p.id+" component, reinstall this SDK");
        offset+=p.bytes;
        if (!full) break;
    }
    return full;
}
string publishingPack(const Driver &driver,string_view platform,string_view format) {
    auto data=readPack(driver.stdlib/"Publish.jalpack",32<<20);
    if (!bundled(data)) {
        const auto *pin=platform.substr(0,8)=="android-" ? &pins[1] :
            (platform.substr(0,4)=="ios-" && format!="jalios" ? &pins[2] : nullptr);
        if (pin) {
            auto file=componentPath(*pin);
            auto hint=string(" component, use jal sdk install ")+pin->id+" FILE.jalpack";
            if (!fs::exists(file)) problem(69,string("missing ")+pin->id+hint);
            auto extra=readPack(file,pin->bytes);
            require(matches(*pin,extra),string("damaged ")+pin->id+hint);
            data+=extra;
        }
    }
    return data;
}
void verifyKit(const Path &root) {
    // Do not treat arbitrary paths from a damaged manifest as SDK files.
    vector<string> files={"README.md","SDK.json","LICENSES.txt",
#ifdef _WIN32
        "bin/jal.exe","bin/jalc.exe",
#else
        "bin/jal","bin/jalc",
#endif
        "stdlib/Std.jalpkg","stdlib/Std.UI.jalpkg","stdlib/Publish.jalpack","stdlib/UNICODE-LICENSE.txt"};
#ifdef __APPLE__
    files.push_back("bin/jal-ios");
#endif
    require(!linkPath(root/"stdlib") && !linkPath(root/"bin"),"linked SDK directory");
    auto sums=readPack(root/"SHA256SUMS",8192), info=readPack(root/"SDK.json",8192);
    string expected;
    for (auto &file:files) {
        auto data=readPack(root/file,32<<20);
        if (file=="stdlib/Publish.jalpack") {
            string edition=bundled(data)?"offline":"standard";
            require(info.find("\"edition\":\""+edition+"\"")!=info.npos,"edition mismatch");
        }
        expected+=hex(digest(data))+"  "+file+"\n";
    }
    require(sums==expected,"SDK files do not match SHA256SUMS");
    require(info.find(string("\"version\":\"")+sdkVersion+"\"")!=info.npos,"SDK version mismatch");
    for (auto &pin:pins) require(info.find(pin.sha)!=info.npos,"SDK component index mismatch");
}
void componentCommand(const Driver &d) {
    auto usage="jal sdk list | verify | install android|ios FILE_OR_HTTPS [--offline] | remove android|ios";
    if (d.argc<3) problem(64,usage);
    auto action=d.argument(2);
    if (action=="verify" && d.argc==3) {
        verifyKit(d.bin.parent_path());
        std::printf("Jalium SDK %s: distribution verified\n",sdkVersion);
        return;
    }
    bool full=bundled(readPack(d.stdlib/"Publish.jalpack",32<<20));
    if (action=="list" && d.argc==3) {
        std::printf("Jalium SDK %s %s\n",sdkVersion,full?"offline":"standard");
        for (auto &pin:pins) {
            const char *status="included";
            if (!full && &pin!=&pins[0]) {
                auto file=componentPath(pin);
                status="available";
                if (linkPath(file) || fs::exists(file)) {
                    status="damaged";
                    if (!linkPath(file) && fs::is_regular_file(file) && fs::file_size(file)==pin.bytes &&
                        matches(pin,readPack(file,pin.bytes))) status="installed";
                }
            }
            std::printf("%s %s %zu %s\n",pin.id,status,pin.bytes,pin.sha);
        }
        return;
    }
    bool remove=action=="remove" && d.argc==4;
    bool install=action=="install" && (d.argc==5 || (d.argc==6 && d.argument(5)=="--offline"));
    if (!remove && !install) problem(64,usage);
    auto id=d.argument(3);
    if (id!="android" && id!="ios") problem(64,usage);
    const auto &pin=pins[id=="android"?1:2];
    if (full) {
        if (remove) problem(64,"cannot remove a bundled component");
        std::printf("%s included\n",pin.id);
        return;
    }
    auto file=componentPath(pin);
    string bytes;
    if (install) {
        auto from=d.argument(4);
        if (packages::https(from)) {
            if (d.argc==6 || packages::isOffline()) problem(69,"offline, provide a local .jalpack file");
            packages::Response body(pin.bytes);
            auto code=packages::request(from,body,{});
            if (code!=200 || body.overflow) problem(69,"component download failed, current version retained");
            bytes=std::move(body.data);
        } else bytes=readPack(fs::u8path(from),pin.bytes);
        require(matches(pin,bytes),"wrong component, SDK version or SHA-256, current version retained");
    }
    makeDirs(file.parent_path());
    EditGuard guard(file);
    require(!linkPath(file),"linked component cache");
    if (fs::exists(file)) writableFile(file);
    if (remove) {
        fs::remove(file);
        std::printf("%s removed\n",pin.id);
    } else {
        if (!fs::exists(file) || fs::file_size(file)!=pin.bytes || !matches(pin,readPack(file,pin.bytes)))
            storeState(file,bytes);
        std::printf("%s installed %s\n",pin.id,pin.sha);
    }
}
} // namespace publishing
