"""Check paired fresh processes and the isolated raw report verifier."""
import contextlib
import copy
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile

root=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(root/"benchmarks"/"numerics"))
import compare


def main():
    with tempfile.TemporaryDirectory() as tmp:
        path=Path(tmp)/"isolated.json"
        subprocess.run([sys.executable,"-IB",compare.__file__,"--only","kernels",
                        "--isolated","--rounds","3","--warmup","1","--mib","1",
                        "--output",path],cwd=root,check=True,stdout=subprocess.DEVNULL)
        report=json.loads(path.read_bytes())
        info=compare.summarize([path])["runs"][path.name]["groups"]["synthetic"]
    participants={"jal","c","tuned"}
    isolation=info["isolation"]
    assert all(set(column)==participants for column in zip(*isolation["schedule"]))
    assert set(isolation["measured"])==participants
    for values in isolation["measured"].values():
        assert values["requests"]==len(info["records"])*3 and values["faults"]>=0

    def reject(f):
        other=copy.deepcopy(report)
        group=other["groups"]["synthetic"]
        rec=group["records"][0]
        f(group,rec,rec["samples"][0])
        with contextlib.redirect_stdout(io.StringIO()):
            try:
                compare.verify(other)
            except ValueError:
                return
        raise AssertionError("accepted edited report from line "+str(f.__code__.co_firstlineno))

    reject(lambda g,r,s:g["programs"].pop("tuned"))
    reject(lambda g,r,s:g["records"].pop())
    reject(lambda g,r,s:g["records"].reverse())
    reject(lambda g,r,s:g["isolation"]["schedule"][0].reverse())
    reject(lambda g,r,s:r.update(items=2))
    reject(lambda g,r,s:r["warmup"][0].update(packet=s["packet"]))
    reject(lambda g,r,s:s.update(packet=r["samples"][2]["packet"]))
    reject(lambda g,r,s:s.update(trial=1))
    reject(lambda g,r,s:s["memory"].pop("jal"))
    reject(lambda g,r,s:s["memory"].update(c=[-1,1,1]))
    reject(lambda g,r,s:s["outputs"]["tuned"].__setitem__(0,-1))
    def edit_heads(group,target,rewrite):
        record=next(r for r in group["records"] if r["name"]==target)
        for result in record["samples"][0]["outputs"].values():
            result[1]=rewrite(result[1])

    reject(lambda g,r,s:edit_heads(g,"dependent-48",lambda h:h[:-8]))
    reject(lambda g,r,s:edit_heads(g,"permutation-48",lambda h:"0"*len(h)))
    reject(lambda g,r,s:edit_heads(g,"dependent-48",lambda h:None))
    reject(lambda g,r,s:edit_heads(g,"word-stats-separate",lambda h:h[8:]))
    reject(lambda g,r,s:edit_heads(g,"word-stats-separate",lambda h:"z"+h[1:]))
    reject(lambda g,r,s:edit_heads(g,"word-stats-together",lambda h:None))
    for i in (0,8,16):
        reject(lambda g,r,s:edit_heads(g,"word-stats-together",
               lambda h:h[:i]+format(int(h[i],16)^1,"x")+h[i+1:]))
    print("ok  rotated native launches and 20 edited reports rejected")


if __name__=="__main__":
    main()
