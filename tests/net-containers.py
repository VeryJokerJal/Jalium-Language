"""Optional Linux cross-architecture test. Both images must already be local.
Usage: python3 -IB tests/net-containers.py ARM64_IMAGE X64_IMAGE
"""
from pathlib import Path
from subprocess import check_output, run
import sys
from tempfile import TemporaryDirectory
from uuid import uuid4

root = Path(__file__).resolve().parents[1]
network = "jalium-" + uuid4().hex
arm, x64 = sys.argv[1:]
images = {"arm64": arm, "x64": x64}
client = """
use Std.Net.Dns;
use Std.Net.Http;
use Std.Tasks;
buffer config[15];
buffer request[200];
buffer reply[256];
main noalloc = {
    used=read into config[0..15];
    ip=Dns.parseIPv4(config[0..used])?;
    n=Http.requestInto(edit request,"GET","service.test","/stop","")?;
    size=Http.get(ip,18765,request[0..n],edit reply,Tasks.timeout(3000)?,1)?;
    m=Http.parse(reply[0..size])?;
    m.status!=200 or reply[m.body..size]!="Jalium\\n" => 1;
    0;
}
"""

def docker(*args, **opts):
    return check_output(["docker", *args], timeout=30, **opts).decode().strip()

with TemporaryDirectory(prefix="jalium-net-") as path:
    folder = Path(path)
    source = (root / "examples/standard/http/main.jal").read_text()
    assert source.count("Tcp.loopback,0")==1
    (folder / "server.jal").write_text(source.replace("Tcp.loopback,0", "0,18765"))
    (folder / "client.jal").write_text(client)
    for arch in images:
        for name in ["client","server"]:
            run([root/"jal","build",folder/(name+".jal"),"--release","--target","linux-"+arch,
                 "-o",folder/(arch+"-"+name)],check=True,cwd=root)
    docker("network","create","--internal",network)
    try:
        for src,dst in [("arm64","x64"),("x64","arm64")]:
            def command(arch,name):
                return ["--pull=never","--platform","linux/"+("amd64" if arch=="x64" else arch),
                        "--network",network,"-v",path+":/tests:ro",
                        "--entrypoint","/tests/"+arch+"-"+name,images[arch]]
            server=docker("run","-d",*command(dst,"server"))
            try:
                ip=docker("inspect","-f","{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}",server)
                assert ip and not ip.startswith("127.")
                assert docker("logs",server)=="18765"
                docker("run","--rm","-i",*command(src,"client"),input=ip.encode())
                assert docker("wait",server)=="0"
                print("ok  isolated HTTP",src,"to",dst)
            finally:
                docker("rm","-f",server)
    finally:
        docker("network","rm",network)
