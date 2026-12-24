// Native file and signing adapter. No shell is involved. Staging outside
// the final path keeps half-written sites and installer failures private.
#pragma once
#include "publish.hpp"
#include "components.hpp"
namespace publishing {
void invoke(vector<string> args) {
#ifdef _WIN32
    std::wstring cmd;
    for (auto &arg:args) {
        if (!cmd.empty()) cmd+=L" ";
        cmd+=quote(fs::u8path(arg).native());
    }
    STARTUPINFOW startup{}; startup.cb=sizeof(startup);
    PROCESS_INFORMATION pi{};
    if (!CreateProcessW(fs::u8path(args.front()).c_str(),cmd.data(),nullptr,nullptr,FALSE,0,nullptr,nullptr,&startup,&pi))
        winError(69,args.front());
    Handle process(pi.hProcess),thread(pi.hThread);
    DWORD code=0;
    if (WaitForSingleObject(process.value,INFINITE)!=WAIT_OBJECT_0 || !GetExitCodeProcess(process.value,&code) || code)
        problem(69,args.front()+" failed");
#else
    vector<char*> argv;
    for (auto &arg:args) argv.push_back(arg.data());
    argv.push_back(nullptr);
    Child child;
    int error=posix_spawn(&child.pid,argv[0],nullptr,nullptr,argv.data(),environ);
    if (error) { child.pid=-1; problem(69,args.front()+": "+std::strerror(error)); }
    auto status=child.wait();
    if (status) problem(69,args.front()+" exited "+to_string(status));
#endif
}
void writeFiles(const Path &out,const Files &files) {
    for (auto &f:files) {
        auto path=f.name.empty()?out:out/fs::u8path(f.name);
        makeDirs(path.parent_path());
        writeExclusive(path,f.data);
#ifndef _WIN32
        if (chmod(path.c_str(),f.executable?0755:0644)) io(73,path);
#endif
    }
}
struct Staging {
    Path path;
    explicit Staging(const Path &parent) {
        makeDirs(parent);
        auto nonce=std::chrono::steady_clock::now().time_since_epoch().count();
        for (unsigned i=0;i<16;i++) {
            path=parent/(".jal-publish-"+to_string(nonce+i));
#ifdef _WIN32
            if (fs::create_directory(path)) return;
#else
            if (mkdir(path.c_str(),0700)==0) return;
#endif
        }
        problem(73,"cannot reserve staging directory in "+textPath(parent));
    }
    ~Staging(){std::error_code ec; fs::remove_all(path,ec);}
};
string inferFormat(const string &target,const Path &dest) {
    auto ext=packages::lower(textPath(dest.extension()));
    for (auto s:{"app","zip","msi","msix","exe","deb","rpm","appimage","dmg","pkg","html","apk","aab","jalios","ipa"})
        if (ext=="."+string(s)) return s;
    if (ext==".gz" && dest.stem().extension()==".tar") return "tar.gz";
    if (target=="wasm32" && ext==".htm") return "html";
    return "portable";
}
void deliver(const Driver &driver,const Project &project,string target,Path dest,string format,
             const string &signer,bool desktop,MobileData &mobile,const string &profile) {
    bool run=desktop && dest.empty(),mac=target=="macos-arm64" || target=="macos-x64";
    if (desktop && !run && (!mac || dest.extension()!=".app")) problem(64,"--app requires a new .app on macOS");
    if (!run) {
        dest=fs::absolute(dest).lexically_normal();
        if (dest.filename().empty() && dest!=dest.root_path()) dest=dest.parent_path();
        require(dest.has_filename(),"provide a new output name");
    }
    if (format.empty()) format=target=="ios-simulator-arm64"?"simulator":inferFormat(target,dest);
    format=packages::lower(format);
    string pack=publishingPack(driver,target,format);
    Assets assets(pack);
    string title=project.name,png;
    if (title.empty()) title=textPath(project.file.stem());
    auto &icon=project.metadata[3];
    if (!icon.empty()) {
        packages::checkPath(icon);
        auto path=project.file.parent_path();
        for (const auto &part:fs::u8path(icon)) {
            path/=part;
            require(!linkPath(path),"linked icon: "+icon);
        }
        png=contents(path,2<<20);
        require(!png.empty(),"empty application icon");
    }
    App app(assets,target,title,project.metadata,png,usesMaterials(driver.source));
    if ((format=="dmg" || format=="pkg") && packages::lower(textPath(dest.extension()))!="."+format)
        problem(64,"specify the matching ."+format+" output extension");
    if (format=="app" && dest.extension()!=".app") problem(64,"specify an .app destination");
    auto parent=run?fs::temp_directory_path():dest.parent_path();
    Staging stage(parent);
    Path product=stage.path/(run?Path("preview"):dest.filename());
    bool signedOutput=false;
    if (app.android() || app.ios()) {
        checkScene(driver.image);
        if (!mobile.expectedScene.empty())
            require(digest(driver.image)==mobile.expectedScene,"iOS input did not reproduce the exported scene");
        if (app.android()) {
            require(!signer.empty(),"Android signing requires --sign FILE.pem with a private key and certificate");
            auto key=fs::u8path(signer);
            require(!linkPath(key) && fs::is_regular_file(key),"missing or linked Android signing PEM");
            auto bytes=contents(key,65536);
            auto data=mobile.output(app,driver.image,format,bytes,uint64_t(std::time(nullptr)));
            android::eraseBytes(bytes.data(),bytes.size());
            writeExclusive(product,data);
            signedOutput=true;
        } else if (format=="jalios") {
            require(profile.empty() && signer.empty() && mobile.expectedScene.empty(),
                    "iOS handoff takes a source project without signing material");
            if (!icon.empty()) {
                auto path=fs::u8path(mobile.project).parent_path()/fs::u8path(icon);
                auto name=textPath(path.lexically_normal());
                bool present=false;
                for (auto &item:mobile.inputs) if (item.name==name) present=true;
                if (!present) mobile.inputs.push_back({name,png});
            }
            writeExclusive(product,mobile.output(app,driver.image,format,{},0));
        } else {
#ifdef __APPLE__
            bool sim=target=="ios-simulator-arm64";
            require(sim ? format=="simulator" && dest.extension()==".app" :
                    (format=="development" || format=="ipa") && dest.extension()==".ipa",
                    "iOS expects simulator .app, development .ipa or distribution .ipa");
            require(sim ? signer.empty() && profile.empty() : !signer.empty() && !profile.empty(),
                    sim?"simulator does not accept a profile":"iOS requires --sign IDENTITY and --profile FILE.mobileprovision");
            mobile.normalize();
            auto work=stage.path/"ios";
            auto payload=work/"Payload/Jalium.app";
            writeFiles(payload,{{"Jalium",app.software(sim?"iphonesimulator":"iphoneos"),true},
                {"scene.wasm",driver.image},{"materials.inc",app.software("materials.inc")},
                {"LICENSES.txt",app.license+"\n"+app.software("Wasm3-LICENSE.txt")}});
            // A top-level Resources directory changes codesign bundle detection.
            writeFiles(payload/"JaliumAssets",mobile.resources);
            writeExclusive(work/"icon.png",app.icon);
            invoke({textPath(driver.bin/"jal-ios"),textPath(work),format,app.id,app.display,
                app.version,to_string(app.build),signer,profile,textPath(product)});
            signedOutput=true;
            if (sim) product=payload;
#else
            problem(69,"use --format jalios and finish iOS signing on Mac");
#endif
        }
    } else
#ifdef __APPLE__
    if (mac && (format=="app" || format=="zip" || format=="pkg" || format=="dmg")) {
        auto root=stage.path/"payload";
        auto bundle=root/fs::u8path(app.name+".app");
        writeFiles(bundle,macFiles(app,driver.image,true));
        string id=signer.empty()?"-":signer;
        for (auto &path:{bundle/"Contents/MacOS/scene",bundle/"Contents/MacOS/metal",bundle}) {
            vector<string> args{"/usr/bin/codesign","--force","--sign",id};
            if (id!="-") {args.push_back("--options");args.push_back("runtime");}
            args.push_back(textPath(path)); invoke(args);
        }
        invoke({"/usr/bin/codesign","--verify","--strict","--deep",textPath(bundle)});
        signedOutput=true;
        if (format=="app") product=bundle;
        if (format=="zip") invoke({"/usr/bin/ditto","-c","-k","--keepParent","--norsrc",textPath(bundle),textPath(product)});
        if (format=="dmg") {
            invoke({"/usr/bin/hdiutil","create","-quiet","-format","UDZO","-fs","HFS+","-volname",app.name,
                "-srcfolder",textPath(root),textPath(product)});
            if (id!="-") invoke({"/usr/bin/codesign","--sign",id,textPath(product)});
        }
        if (format=="pkg") {
            vector<string> args{"/usr/bin/pkgbuild","--root",textPath(root),"--identifier",app.id,
                "--version",app.version,"--install-location","/Applications"};
            if (const char *installer=getenv("JALIUM_INSTALLER_IDENTITY");installer && *installer) {
                args.push_back("--sign"); args.push_back(installer);
            }
            args.push_back(textPath(product)); invoke(args);
        }
    } else
#endif
    {
        auto files=publish(app,driver.image,format);
        writeFiles(product,files);
        if (!signer.empty()) {
#ifdef _WIN32
            if (format=="exe" || format=="msi" || format=="msix") {
                auto tool=_wgetenv(L"JALIUM_SIGNTOOL");
                if (!tool || !Path(tool).is_absolute()) problem(69,"set JALIUM_SIGNTOOL to the full signtool.exe path");
                invoke({textPath(tool),"sign","/fd","SHA256","/sha1",signer,textPath(product)});
                invoke({textPath(tool),"verify","/pa",textPath(product)});
                signedOutput=true;
            }
#elif defined(__linux__)
            if (format=="rpm") {
                invoke({"/usr/bin/rpmsign","--define","_gpg_name "+signer,"--addsign",textPath(product)});
                signedOutput=true;
            }
#endif
            if (!signedOutput) problem(69,"requested signing identity cannot be applied on this host or format");
        }
    }
    if (run) {
        if (mac) invoke({textPath(product/"metal"),textPath(product/"scene")});
        else if (target.find("windows-")==0) invoke({textPath(product/"Jalium.exe")});
        else invoke({textPath(product/"vulkan"),textPath(product/"scene")});
        return;
    }
    EditGuard guard(dest);
    if (linkPath(dest) || fs::exists(dest)) problem(73,"destination exists: "+textPath(dest));
    fs::rename(product,dest);
    auto signing=signedOutput?(mac?(signer.empty() || signer=="-"?"app signed ad hoc":"app signed"):"signed"):"unsigned";
    std::printf("%s %s %s %s -> %s\n",target.c_str(),format.c_str(),app.version.c_str(),signing,textPath(dest).c_str());
    if (target.find("linux-")==0) std::fprintf(stderr,"Requires %s\n",linuxNeeds);
}
} // namespace publishing
