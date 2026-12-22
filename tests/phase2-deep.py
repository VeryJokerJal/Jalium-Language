"""Execute the full deep suite partitioned by ISA. Write outside the checkout."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import subprocess, sys

root = Path(__file__).resolve().parents[1]
out = Path(sys.argv[1]).resolve()
assert root not in out.parents
out.mkdir()
hosts = [line.split()[1] for line in (root/"bootstrap/SHA256SUMS").read_text().splitlines()]
assert len(set(hosts)) == len(hosts) == 6


def verify(host):
    with (out/(host+".log")).open("wb") as log:
        extra = [] if host==hosts[0] else ["--machine-only"]
        rc = subprocess.call(["node","tests/verify.mjs","--deep","--machine="+host,*extra], cwd=root,
                             stdout=log, stderr=subprocess.STDOUT)
    print(host,rc,flush=True)
    return rc


with ThreadPoolExecutor(max_workers=6) as pool:
    codes = list(pool.map(verify,hosts))
sys.exit(int(any(codes)))
