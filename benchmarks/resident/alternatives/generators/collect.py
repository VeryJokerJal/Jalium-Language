"""Pack the trial streams. No XML, other processes' data or original payloads."""
import json
from pathlib import Path
import sys

t = Path(__file__).resolve().parent
base = Path('benchmarks/resident/alternatives')
sys.path.insert(0, 'benchmarks/resident/counters')
sys.path.insert(0, str(base))
import run
import bench
import method

def rows(key):
    return [json.loads(s) for s in (t/(key+'.jsonl')).read_bytes().splitlines()]

def get(k):
    return run.read_json(t/(k+'.json.gz'))

def collect():
    original = get('final3/measurements')
    pack = run.read_json(t/'programs.json')
    for k, expected in pack['hashes'].items():
        method.require(bench.sha(t/k) == expected, k)
    out = dict(programs=pack, environment=original['environment'], compiler=original['compiler_sha256'],
               inputs={k: {a:x['dataset'][a] for a in ('data_sha256','output_sha256')}
                       for k,x in original['datasets'].items()},
               method_sha256=bench.sha(base/'method.py'), hits=run.read_json(t/'dicthits.json'),
               gpu=rows('device-frequency'))
    out['screens'] = {k:rows(k) for k in method.SCREENS}
    for src,dest in [('confirm','confirmation'),('challenger-fixed','fixed'),('challenge','challenge'),
                     ('challenge-fixed','additional_fixed'),('challenger-profiles','profiles')]:
        out[dest] = get(src)
    configs = get('final3/profiles')['configs']
    out['profiles']['configs'] = {key: configs[key] for key in out['profiles']['groups']}
    out['reference_sha256'] = bench.sha(t/'challenger-fixed.json.gz')
    run.write_json(base/'results.json.gz',out)

if __name__ == '__main__':
    collect()
