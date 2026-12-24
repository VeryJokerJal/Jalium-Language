#!/usr/bin/env python3
"""Preserve target rows from recordings under the 100-sample acceptance limit."""
from contextlib import nullcontext
from pathlib import Path
from unittest.mock import patch
import argparse
import sys

sys.dont_write_bytecode=True
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent/'counters'))
import access
import apple
import bench
import fold
import pages
import run
from method import require

SOURCES = [
    ('results','challenger',nullcontext), ('addresses','routing',nullcontext),
    ('access','access',access.events), ('fold','fold',fold.events),
    ('reduction','erase',nullcontext), ('pages','vm',pages.events)
]


def shorter(lab, records, sources=SOURCES):
    out = {}
    cpu_count = fold.timeline.primary()['environment']['cores']
    for name,prefix,context in sources:
        with context():
            doc = run.read_json(HERE/(name+'.json.gz'))
            datasets = doc['datasets'] if name=='access' else doc['profiles']['datasets']
            for tag,d in datasets.items():
                runs = d['runs'] if name=='access' else d
                for slot,series in runs.items():
                    for turn,rec in enumerate(series):
                        for j in range(rec['incomplete_attempts']):
                            stem = f'{prefix}-{tag}-{slot}-{turn}'+(f'-retry{j}' if j else '')
                            k = rec['program']
                            if lab:
                                work = lab/'final3'
                                files = work/stem
                                app = (work if name=='access' and k not in access.ENGINE else lab)/k
                                # Read target-process rows using the original event schema,
                                # deferring the minimum sample check to the validation below.
                                with patch.object(apple,'summarize',lambda _:None):
                                    row=apple.parse(app,rec['kind'],files/'toc.xml',files/'samples.xml')
                                require(row['program']==Path(k).name,'Traced program')
                                row.update(program=k, output_sha256=bench.sha(files/'plan.bin'),
                                           repetition=rec['repetition'])
                            else:
                                row=records[stem]
                            for key in ('sha256','program','output_sha256','kind','repetition','attributes'):
                                require(row[key]==rec[key],(key,stem))
                            require(len(row['samples'])<100 and row['ignored']>=0 and
                                    all(len(v)==10 and v[0]>=0 and 0<=v[1]<cpu_count and min(v[2:])>=0
                                        for v in row['samples']),stem)
                            try:
                                apple.summarize(row)
                            except ValueError as e:
                                require(str(e)=='Too few target samples',stem)
                            else:
                                raise ValueError('Unexpected valid recording')
                            print('Excluded',stem,k,rec['kind'],len(row['samples']),'samples')
                            out[stem]=row
    if not lab:
        require(out==records,'Extra attempts')
    return out


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--traces',type=Path,help='Collect from an existing trace workspace')
    parser.add_argument('--source',type=Path,default=HERE/'short.json.gz')
    args=parser.parse_args()
    if args.traces:
        require(not args.source.exists(),'Use a new output')
        run.write_json(args.source,shorter(args.traces,None))
    shorter(None,run.read_json(args.source))
