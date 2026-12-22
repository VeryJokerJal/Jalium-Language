"""Turn a single application's native UI trace into reproducible measurements."""
import argparse
import json
import math
from pathlib import Path
import re

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("trace", type=Path)
parser.add_argument("--device", required=True)
parser.add_argument("--meminfo", type=Path, help="Android dumpsys meminfo samples")
args = parser.parse_args()
log = args.trace.read_text()
# log show can contain older launches. Keep the last process with a clock tick.
if not args.meminfo:
    pid = re.findall(r"Jalium\[(\d+):\w+\] Jalium frame 17 ", log)[-1]
    log = "\n".join(line for line in log.splitlines() if "Jalium[" + pid + ":" in line)
frames = re.findall(r"frame (\d+) (\d+x\d+) us=(\d+)", log)
assert "suspended" in log and {11, 12, 15, 16, 17, 19} <= {int(k) for k, _, _ in frames}
assert len({size for _, size, _ in frames}) >= 2


def stats(values):
    ordered = sorted(values)
    return dict(count=len(values), p50=ordered[math.ceil(len(values)*.5)-1],
                p95=ordered[math.ceil(len(values)*.95)-1], samples=values)


report = dict(device=args.device, surfacePixels=sorted({size for _, size, _ in frames}),
              inputToHostCompletionMs=stats([float(v) for v in re.findall(r"input_ms=([\d.]+)", log)]),
              tickWorkMs=stats([int(t)/1000 for k, _, t in frames if k == "17"]),
              suspendCount=log.count("suspended"), resumeCount=log.count("frame 19 "),
              eventKinds=[int(k) for k, _, _ in frames],
              note="Host timings include control updates, exclude screen presentation. Untrimmed samples.")
if args.meminfo:
    samples = re.findall(r"TOTAL PSS:\s+(\d+)\s+TOTAL RSS:\s+(\d+)", args.meminfo.read_text())
    report.update(pssSampleKiB=[int(p) for p, _ in samples], rssSampleKiB=[int(r) for _, r in samples],
                  maxSampledPssKiB=max(int(p) for p, _ in samples), maxSampledRssKiB=max(int(r) for _, r in samples))
else:
    report.update(peakRssBytes=max(map(int, re.findall(r"peak=(\d+)", log))))
print(json.dumps(report, ensure_ascii=False, indent=2))
