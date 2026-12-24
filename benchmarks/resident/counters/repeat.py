#!/usr/bin/env python3
"""Independent balanced rerun of the frozen archive finalists. No result is dropped."""
import argparse
import os
import random
import sys
from pathlib import Path

sys.dont_write_bytecode = True
import run
import bench

SEED_OFFSET = 2000


def order(tag, entry):
    rng = random.Random(bench.SEED + SEED_OFFSET + bench.TAGS.index(tag))
    return bench.balanced(entry['finalists'], rng)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--work', type=Path, required=True)
    ap.add_argument('--inputs', type=Path)
    ap.add_argument('--cc', default='clang')
    args = ap.parse_args()
    work = args.work.resolve()
    path = work / 'repeat.json.gz'
    doc = run.read_json(work / 'measurements.json.gz')
    run.verify_files(work, doc)
    if run.environment(args.cc) != doc['environment']:
        raise ValueError('Machine or toolchain changed')
    h = bench.sha(Path(__file__))
    report = run.read_json(path) if path.exists() else dict(
        start=run.now(), script=h, seed_offset=SEED_OFFSET, datasets={})
    if h != report['script'] or report['seed_offset'] != SEED_OFFSET:
        raise ValueError('Recheck script changed during run')
    # Reverse the order of the corpora. Reshuffle rows and labels.
    for tag in reversed(bench.TAGS):
        if tag in report['datasets']:
            continue
        entry = doc['datasets'][tag]
        data, answer, _ = bench.capture(tag, work, args.inputs or work)
        rows, load = [], []
        print(run.now(), tag, os.getloadavg(), flush=True)
        for group in order(tag, entry):
            load.append(os.getloadavg())
            rows.append([bench.trial(work, k, data, answer) for k in group])
        bench.confirm.verify_input(data, answer, entry['dataset'])
        observed = dict(finalists=entry['finalists'], output_sha256=bench.digest(answer),
                        confirmation_warmups=rows[:bench.WARMUPS], confirmation=rows[bench.WARMUPS:],
                        load=load, finish=run.now())
        observed['fastest_c'] = run.fastest(observed)
        report['datasets'][tag] = observed
        run.verify_files(work, doc)
        run.write_json(path, report)
        print(observed['finish'], tag, bench.medians(observed['confirmation']), flush=True)


if __name__ == '__main__':
    main()
