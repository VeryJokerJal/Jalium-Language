"""Install the archive in a fresh simulator only, then run UIKit integration tests."""
import argparse, json, shutil, subprocess, tempfile
from pathlib import Path

parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument("mobile",type=Path)
parser.add_argument("output",type=Path)
parser.add_argument("--runtime",default="com.apple.CoreSimulator.SimRuntime.iOS-27-3")
parser.add_argument("--device",required=True)
args=parser.parse_args()
out=args.output.resolve()
out.mkdir(parents=True)
project=out/"ui-ios"
shutil.copytree(Path(__file__).parent/"ui-ios",project)
def sim(*cmd):
    return subprocess.check_output(["xcrun","simctl",*cmd],text=True,timeout=240).strip()

device=sim("create","Jalium M17 "+args.device,"com.apple.CoreSimulator.SimDeviceType."+args.device,args.runtime)
try:
    sim("boot",device)
    sim("bootstatus",device,"-b")
    for title in ("Bay","Prism","Postcard"):
        folder=out/title
        folder.mkdir()
        path=args.mobile/f"Jalium-{title}-ios-simulator-arm64.zip"
        subprocess.run(["unzip","-q",path,"-d",folder],check=True)
        bundle=folder/"Jalium.app"
        subprocess.run(["codesign","--verify","--strict",bundle],check=True)
        sim("install",device,bundle)
    subprocess.run(["xcodebuild","-project",project/"Probe.xcodeproj","-scheme","Probe","-destination",
                    "platform=iOS Simulator,id="+device,"-derivedDataPath",out/"build",
                    "-parallel-testing-enabled","NO","-resultBundlePath",out/"Probe.xcresult","test"],
                   check=True,timeout=550)
    subprocess.run(["xcrun","xcresulttool","export","attachments","--path",out/"Probe.xcresult",
                    "--output-path",out/"screens"],check=True)
    (out/"result.json").write_text(json.dumps(dict(runtime=args.runtime,device=args.device,
        installed=["Bay","Prism","Postcard"],tests=["Probe.testCard","Probe.testScene"]),indent=2)+"\n")
finally:
    subprocess.run(["xcrun","simctl","shutdown",device],timeout=100)
    sim("delete",device)
