// In-memory JPK1 reader for the preview worker. One Wasm instance per
// archive. No WASI preopens, process arguments, terminal or filesystem.
#include <algorithm>
#include "../publish/png.hpp"
#include <array>
#include <charconv>
#include <cstdint>
#include <cstring>
#include <filesystem>
#include <string>
#include <string_view>
#include <unordered_set>
#include <vector>
using namespace std::string_view_literals;
namespace fs = std::filesystem;
constexpr size_t maxSource = (32u<<20)-8;

extern "C" __attribute__((import_module("host"),import_name("field")))
void field(unsigned, const char *,size_t);
static void emit(unsigned kind, std::string_view text) {
    field(kind,text.data(),text.size());
}
[[noreturn]] void problem(int,const std::string &reason) {
    emit(0,reason);
    __builtin_trap();
}
#include "../identifier.hpp"
#include "../package-format.hpp"
#include "../portable.hpp"

extern "C" __attribute__((export_name("accepts")))
bool accepts(const char *range,const char *version) {
    return packages::Range(range).contains(packages::exact(version));
}

extern "C" __attribute__((export_name("unpack")))
void unpack(const char *data,size_t n) {
    std::string_view bytes(data,n);
    auto package=packages::decode(bytes);
    emit(1,package.id);
    emit(2,package.version);
    emit(3,packages::hex(packages::digest(bytes)));
    for (auto &d:package.deps) {
        emit(4,d.id); emit(5,d.version); emit(6,d.file);
    }
    for (auto &item:package.items) {
        if (item.kind=="native") problem(65,"Native package code is disabled in preview");
        if (item.kind=="resource") {
            emit(10,item.name); emit(11,item.bytes);
        } else if (item.kind=="source") {
            emit(7,item.name); emit(8,item.bytes);
        } else if (item.kind=="ir") {
            unsigned ordinal=0;
            for (auto &unit:packages::ir::lower(item.bytes).units) {
                emit(7,"library.jir#"+std::to_string(++ordinal));
                emit(8,unit);
            }
        }
    }
}

#include "../publish/publish.hpp"

static publishing::MobileData mobile;
extern "C" __attribute__((export_name("addFile")))
void addFile(bool resource,const char *path,size_t pathSize,const char *bytes,size_t length) {
    auto &files=resource?mobile.resources:mobile.inputs;
    files.push_back({std::string(path,pathSize),std::string(bytes,length)});
}
// Each export gets a fresh instance. The input snapshot and the immutable
// runtime bundle enter as bytes. The only result is a single download.
extern "C" __attribute__((export_name("publish")))
void publishImage(const char *assets,size_t assetSize,const char *program,size_t size,
                  const char *config,size_t length,const char *png,size_t pngSize,bool effects,const char *pem,size_t pemSize,uint32_t now) {
    std::string_view rest(config,length);
    auto fieldValue=[&]() {
        auto n=rest.find('\0');
        publishing::require(n!=rest.npos,"invalid application settings");
        std::string value(rest.substr(0,n));
        rest.remove_prefix(n+1);
        return value;
    };
    auto target=fieldValue(),format=fieldValue(),name=fieldValue();
    std::array<std::string,8> settings;
    for (auto &item:settings) item=fieldValue();
    publishing::Assets pack({assets,assetSize});
    publishing::App app(pack,target,name,settings,std::string(png,pngSize),effects);
    if (app.android() || app.ios()) {
        mobile.project=fieldValue();
        emit(9,mobile.output(app,std::string(program,size),format,std::string_view(pem,pemSize),now));
        return;
    }
    auto files=publishing::publish(app,std::string(program,size),format);
    if (files.size()==1 && files[0].name.empty()) emit(9,files[0].data);
    else {
        publishing::require(format=="site" || format=="pwa","unsupported directory download");
        emit(9,publishing::zip(files));
    }
}
