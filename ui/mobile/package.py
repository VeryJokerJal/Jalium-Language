"""Offline mobile toolchain adapter. Compile a fixed scene into each application."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time
from zipfile import ZipFile, ZIP_DEFLATED
import plistlib

ROOT = Path(__file__).resolve().parents[2]
MOBILE = ROOT / "ui/mobile"
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("project",type=Path)
parser.add_argument("--target",required=True,choices=["ios-arm64","ios-simulator-arm64","android-arm64","android-x64"])
parser.add_argument("--release",action="store_true")
parser.add_argument("-o",required=True,type=Path)
args = parser.parse_args()
target = args.target
dest = args.o.resolve()
if dest.exists():
    parser.error("Output already exists")
android = target.startswith("android")
sim = "simulator" in target
name = args.project.stem
slug = re.sub("[^a-z0-9]","",name.lower()) or "app"
if not slug[0].isalpha():
    slug = "app"+slug
identifier = "org.jalium.m16."+slug
title = {"prism":"光谱透镜","postcard":"山海明信片","bay":"海湾"}.get(slug,"Jalium")

def run(*cmd):
    subprocess.run(list(map(str,cmd)),check=True,cwd=work)

def compile_scene():
    run("node",ROOT/"tools/ui-render.mjs",target,work)
    cmd=["node",ROOT/"tools/ui-scene.mjs",args.project.resolve(),"--target",target,"-o","scene.jsc"]
    if args.release:
        cmd.append("--release")
    run(*cmd)
    flags = ["-Os" if args.release else "-O0","-I.","-DJALIUM_MOBILE","-fvisibility=hidden","-fPIC"]
    if android:
        ndk=Path(os.environ["ANDROID_NDK_HOME"])
        tools=next((ndk/"toolchains/llvm/prebuilt").glob("*/bin"))
        arch="aarch64" if target=="android-arm64" else "x86_64"
        ext=".exe" if os.name=="nt" else ""
        cc=[tools/("clang"+ext),"--target="+arch+"-linux-android26"]
        cxx=[tools/("clang++"+ext),"--target="+arch+"-linux-android26"]
    else:
        sdk="iphonesimulator" if sim else "iphoneos"
        prefix=["xcrun","--sdk",sdk]
        flags+=["-target","arm64-apple-ios16.0"+("-simulator" if sim else "")]
        cc=prefix+["clang"]
        cxx=prefix+["clang++"]
    run(*cc,*flags,"-c",MOBILE/"scene.S","-o","scene.o")
    run(*cxx,*flags,"-std=c++17","-fno-lto","-c","ui-jal.cpp",ROOT/"ui/native/bindings.cpp")
    args2=[*cxx,*flags,"-std=c++17","ui-jal.o","bindings.o","scene.o"]
    if android:
        run(*args2,MOBILE/"android.cpp","-shared","-static-libstdc++","-Wl,--no-undefined","-Wl,-z,max-page-size=16384",
            "-landroid","-lvulkan","-llog","-o","libjalium.so")
    else:
        run(*args2,"-fobjc-arc",MOBILE/"apple.mm","-framework","UIKit","-framework","CoreGraphics","-framework","Metal","-framework","QuartzCore",
            "-framework","UniformTypeIdentifiers","-o","Jalium")

def assets(folder,names):
    for name in names:
        shutil.copy(ROOT/"ui/shaders"/name,folder/name)

def ios():
    bundle=output/"Jalium.app"
    bundle.mkdir()
    shutil.copy(work/"Jalium",bundle)
    assets(bundle,["materials.inc"])
    info=dict(CFBundleIdentifier=identifier,CFBundleDisplayName=title,CFBundleName="Jalium",
              CFBundleExecutable="Jalium",CFBundlePackageType="APPL",CFBundleVersion="1",
              CFBundleShortVersionString="1.0",MinimumOSVersion="16.0",LSRequiresIPhoneOS=True,
              UIDeviceFamily=[1,2],UIApplicationSceneManifest={"UIApplicationSupportsMultipleScenes":False,
              "UISceneConfigurations":{"UIWindowSceneSessionRoleApplication":[{"UISceneConfigurationName":"Jalium","UISceneDelegateClassName":"WindowDelegate"}]}},
              UILaunchScreen={},UISupportedInterfaceOrientations=[
              "UIInterfaceOrientation"+v for v in ["Portrait","PortraitUpsideDown","LandscapeLeft","LandscapeRight"]])
    (bundle/"Info.plist").write_bytes(plistlib.dumps(info))
    if sim:
        run("codesign","--force","-s","-",bundle)
    else:
        identity=os.getenv("JALIUM_SIGN_IDENTITY")
        profile=os.getenv("JALIUM_PROFILE")
        if identity and profile:
            shutil.copy(profile,bundle/"embedded.mobileprovision")
            run("codesign","--force","-s",identity,"--entitlements",os.environ["JALIUM_ENTITLEMENTS"],bundle)
            with ZipFile(output/"Jalium.ipa","w",ZIP_DEFLATED) as z:
                for f in bundle.rglob("*"):
                    if f.is_file():
                        z.write(f,"Payload/"+str(f.relative_to(output)))
        else:
            print("Device app requires a matching provisioning profile and signing identity before installation.")

def android_services():
    project=args.project.resolve()
    file=project/"ui-services.json" if project.is_dir() else project.with_suffix(".ui-services.json")
    if not file.exists():
        return ""
    config=json.loads(file.read_text("utf8"))
    permissions={"camera":"CAMERA","notifications":"POST_NOTIFICATIONS"}
    if isinstance(config,dict) and isinstance(config.get("activeX"),str):
        del config["activeX"]  # Only the linked Windows host can load a COM control.
    if not isinstance(config,dict) or any(k not in permissions or type(v) is not bool for k,v in config.items()):
        parser.error("ui-services.json accepts only camera and notifications booleans")
    tags=['<uses-permission android:name="android.permission.'+v+'"/>' for k,v in permissions.items() if config.get(k)]
    if config.get("camera"):
        tags += ['<uses-feature android:name="android.hardware.'+feature+'" android:required="false"/>'
                 for feature in ["camera","camera.autofocus","camera.any"]]
    return "\n  ".join(tags)

def apk():
    sdk=Path(os.environ["ANDROID_HOME"])
    tools=Path(os.getenv("JALIUM_BUILD_TOOLS",sdk/"build-tools/35.0.0"))
    platform=os.getenv("JALIUM_ANDROID_PLATFORM","android-35")
    if not re.fullmatch(r"android-[0-9]+",platform):
        parser.error("JALIUM_ANDROID_PLATFORM must name an installed Android platform, e.g. android-35")
    jar=sdk/"platforms"/platform/"android.jar"
    if not jar.is_file():
        parser.error("Missing SDK platform: "+str(jar))
    manifest=(MOBILE/"AndroidManifest.xml").read_text().replace("@APP_ID@",identifier).replace("@TITLE@",title)
    (work/"AndroidManifest.xml").write_text(manifest.replace("@SERVICES@",android_services()), encoding="utf8")
    res=work/"assets"
    res.mkdir()
    assets(res,["materials.spv","bay.vert.spv","bay.frag.spv"])
    exe=".exe" if os.name=="nt" else ""
    script=".bat" if os.name=="nt" else ""
    run(tools/("aapt2"+exe),"link","-I",jar,"--manifest","AndroidManifest.xml","-A",res,"-o","base.apk")
    (work/"classes").mkdir()
    run("javac","-encoding","UTF-8","--release","11","-classpath",jar,"-d","classes",MOBILE/"Main.java",MOBILE/"Services.java",MOBILE/"SheetDocuments.java")
    run(tools/("d8"+script),"--min-api","26","--lib",jar,"--output",".",*sorted((work/"classes").rglob("*.class")))
    abi="arm64-v8a" if target=="android-arm64" else "x86_64"
    with ZipFile(work/"base.apk","a",ZIP_DEFLATED) as z:
        z.write(work/"classes.dex","classes.dex")
        z.write(work/"libjalium.so",f"lib/{abi}/libjalium.so")
    run(tools/("zipalign"+exe),"-f","4","base.apk","aligned.apk")
    keystore=os.getenv("JALIUM_KEYSTORE")
    alias=os.getenv("JALIUM_KEY_ALIAS","jalium")
    if not keystore:
        keystore=work/"test.p12"
        os.environ["JALIUM_STORE_PASS"]="android"
        run("keytool","-genkeypair","-keyalg","RSA","-keysize","2048","-storepass:env","JALIUM_STORE_PASS",
            "-alias",alias,"-keystore",keystore,"-validity","365","-dname","CN=Jalium local test")
        print("Using an ephemeral development certificate. Use a stable keystore for upgrades.")
    run(tools/("apksigner"+script),"sign","--v4-signing-enabled","false","--ks",keystore,"--ks-key-alias",alias,
        "--ks-pass","env:JALIUM_STORE_PASS","--out",output/"Jalium.apk","aligned.apk")
    run(tools/("apksigner"+script),"verify",output/"Jalium.apk")

with tempfile.TemporaryDirectory(prefix="jalium-mobile-",dir=dest.parent) as tmp:
    work=Path(tmp)
    output=work/"dist"
    output.mkdir()
    compile_scene()
    (apk if android else ios)()
    (output/"SHA256SUMS").write_text("".join(hashlib.sha256(p.read_bytes()).hexdigest()+"  "+str(p.relative_to(output))+"\n"
                                      for p in sorted(output.rglob("*")) if p.is_file()))
    # A newly verified APK may briefly be open without delete sharing on
    # Windows. Preserve atomic publication and never replace a user's output.
    for attempt in range(6):
        if dest.exists():
            raise FileExistsError(dest)
        try:
            output.rename(dest)
            break
        except PermissionError as error:
            if getattr(error,"winerror",None) not in (5,32) or attempt==5:
                raise
            time.sleep(.05*2**attempt)
    print(target,identifier,dest)
