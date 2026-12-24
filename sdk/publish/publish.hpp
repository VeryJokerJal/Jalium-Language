#pragma once
#include "web.hpp"
#include "installer.hpp"
#include "linux.hpp"
#include "apple.hpp"
#include "mobile.hpp"
namespace publishing {
Files macFiles(const App &a,const string &scene,bool bundle) {
    string host=a.software("metal-"+a.arch);
    require(get(scene,0)==0xfeedfacf && get(scene,4)==(a.arch=="arm64"?0x100000cu:0x1000007u) &&
            get(host,4)==get(scene,4),"incompatible Metal host");
    Files files{{"metal",host,true},{"scene",scene,true},{"bay.metal",a.software("bay.metal")}};
    if (a.materials) files.push_back({"materials.inc",a.software("materials.inc")});
    if (!bundle) {
        files.push_back({"Start.command","#!/bin/sh\nset -eu\nbase=$(CDPATH= cd -- \"$(dirname -- \"$0\")\" && pwd)\n"
            "exec \"$base/metal\" \"$base/scene\" \"$@\"\n",true});
        files.push_back({"LICENSES.txt",a.license});
        return files;
    }
    for (auto &file:files) file.name=(file.executable?"Contents/MacOS/":"Contents/Resources/")+file.name;
    files.push_back({"Contents/Resources/App.icns","icns"+be(a.icon.size()+16)+"ic09"+be(a.icon.size()+8)+a.icon});
    files.push_back({"Contents/Resources/LICENSES.txt",a.license});
    files.push_back({"Contents/Info.plist",R"(<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "https://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>metal</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleIconFile</key><string>App.icns</string>
<key>NSHighResolutionCapable</key><true/>
<key>LSMinimumSystemVersion</key><string>12.0</string>
<key>CFBundleIdentifier</key><string>)"+a.id+"</string>\n"
        "<key>CFBundleName</key><string>"+xml(a.display)+"</string>\n"
        "<key>CFBundleDisplayName</key><string>"+xml(a.display)+"</string>\n"
        "<key>CFBundleVersion</key><string>"+a.version+"</string>\n"
        "<key>CFBundleShortVersionString</key><string>"+a.version+"</string>\n"
        "</dict></plist>\n"});
    return files;
}
Files single(string bytes,bool executable=false) {return {{"",std::move(bytes),executable}};}
Files publish(const App &a,const string &scene,const string &format) {
    if (a.target=="wasm32") {
        auto files=web(a,scene,format);
        if (format=="html") files.front().name="";
        return files;
    }
    if (a.target=="macos-"+a.arch) {
        require(format=="app" || format=="zip" || format=="dmg" || format=="pkg" || format=="portable",
                "macOS formats: app, zip, dmg, pkg");
        auto files=macFiles(a,scene,format!="portable");
        if (format=="pkg") return single(pkg(a,std::move(files)));
        if (format=="dmg") return single(dmg(a,files));
        if (format=="zip") return single(zip(under(a.name+".app",std::move(files))));
        return files;
    }
    if (a.target=="windows-"+a.arch) {
        auto exe=windows(a,scene);
        if (format=="exe") return single(std::move(exe),true);
        if (format=="portable") return {{"Jalium.exe",std::move(exe),true}};
        if (format=="zip") return single(zip({{a.name+".exe",exe,true},{"LICENSES.txt",a.license}}));
        if (format=="msi") return single(msi(a,exe));
        if (format=="msix") return single(msix(a,exe));
        problem(64,"Windows formats: exe, zip, msi, msix");
    }
    if (a.target=="linux-"+a.arch) {
        auto files=linuxFiles(a,scene);
        if (format=="portable") return files;
        if (format=="appimage") return single(appImage(a,std::move(files)),true);
        if (format=="tar.gz") return single(tar(under(a.name,std::move(files))));
        auto install=linuxInstall(a,std::move(files));
        if (format=="deb") return single(deb(a,install));
        if (format=="rpm") return single(rpm(a,install));
        problem(64,"Linux formats: appimage, tar.gz, deb, rpm");
    }
    problem(64,"unsupported UI target: "+a.target);
}
} // namespace publishing
