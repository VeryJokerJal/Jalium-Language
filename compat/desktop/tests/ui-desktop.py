"""Exercise the local Jalium.UI host with a compiled Jalium caller."""
import subprocess
import sys
import tempfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
host = Path(sys.argv[1]).resolve()
catalogue = subprocess.check_output([host, "--catalogue"], cwd=root, timeout=60).decode().splitlines()
expected = (root / "docs/ui-desktop-types.txt").read_text().splitlines()
assert set(expected) <= set(catalogue), set(expected) - set(catalogue)
assert len(catalogue) == len(set(catalogue))
print("constructed", len(catalogue), flush=True)
source = (root / "examples/ui/catalogue/main.jal").read_text()
# Reuse the gallery's real preview functions. Querying Heading after each
# update synchronizes the producer with the UI dispatcher, including JSON.
test = source[:source.index("main noalloc =")] + """
main noalloc = {
    n=UI.catalogue(edit names)?;
    cursor[0] -> n;
    do filter("buTton")?;
    cursor[1]==0 => 1;
    do filter("")?;
    cursor[1]!=EXPECTED => 2;
    do build()?;
    do refresh()?;
    each i<cursor[1] {
        do preview(names[starts[i]..ends[i]])?;
        do UI.get(31,"Heading","Text")?;
        a=UI.receive(edit data)?;
        a.id!=30 or a.size==0 => 3;
        do UI.set("Details","Text",data[0..a.size])?;
        b=UI.receive(edit data)?;
        b.id!=31 or data[0..b.size]!=names[starts[i]..ends[i]] => 4;
    }
    do UI.set("Query","Text","中文 & <tag>")?;
    event=UI.receive(edit data)?;
    event.id!=1 or data[0..event.size]!="中文 & <tag>" => 5;
    0;
}
""".replace("EXPECTED", str(len(catalogue)))
with tempfile.TemporaryDirectory() as folder:
    src = Path(folder) / "desktop.jal"
    scene = Path(folder) / "scene"
    src.write_text(test)
    subprocess.run([root.parents[1] / "jal", "ui", "build", src, "--release", "-o", scene], check=True)
    subprocess.run([host, scene], check=True, timeout=120)
print("ok  desktop catalogue, filtering, updates, metadata, change event")
