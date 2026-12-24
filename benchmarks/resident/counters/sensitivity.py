#!/usr/bin/env python3
"""Sensitivity check for partial Instruments captures. Retain every recording."""
import argparse
import statistics as st
import sys
from pathlib import Path

sys.dont_write_bytecode = True
import run
import apple
import bench
import phases
from bench import TAGS

# Diagnostic filters set after noticing multi-second traces. The
# reference counts include system activity. These ratios are sanity
# checks, not exact estimates of user-space sampling coverage.
MAX_SPAN_MS = 500
MIN_INSTRUCTIONS = 0.8
MIN_CYCLES = 0.5


def compare(record, entry):
    reference = entry['diagnostic']['samples'][record['program']][phases.WARM:]
    values = apple.summarize(record)
    pc = record['kind'] == 'pc'
    field = 'cycles' if pc else 'instructions'
    expected = st.median(r[field] for r in reference)
    observed = sum(values.values()) if pc else values['FIXED_INSTRUCTIONS']
    ratio = observed / expected
    instants = [s[0] for s in record['samples']]
    ms = (max(instants) - min(instants))/1e6
    return dict(span_ms=ms, ratio=ratio,
                accepted=ms <= MAX_SPAN_MS and (MIN_CYCLES if pc else MIN_INSTRUCTIONS) <= ratio <= 1.2)


def filtered(doc, profiles, extra):
    # Always take the first qualifying recording for an affected cell.
    # The original group stays available for an unfiltered analysis.
    result = dict(datasets={})
    for tag in TAGS:
        entry = doc['datasets'][tag]
        records = []
        attempts = extra['datasets'][tag]
        invalid = set()
        for n, base in enumerate(profiles['datasets'][tag]):
            candidate = base
            if not compare(base, entry)['accepted']:
                invalid.add(str(n))
                for rep in attempts.get(str(n), []):
                    if compare(candidate, entry)['accepted']:
                        raise ValueError('Unexpected extra trial after a qualifying recording')
                    for key in ('program', 'kind', 'repetition', 'sha256', 'output_sha256', 'attributes'):
                        if rep[key] != base[key]:
                            raise ValueError(f'Sensitivity control changed {key}')
                    candidate = rep
                if not compare(candidate, entry)['accepted']:
                    raise ValueError(f'Incomplete sensitivity check {tag} {n}')
            records.append(candidate)
        if invalid != set(attempts):
            raise ValueError('Unexpected replacement')
        result['datasets'][tag] = records
    return result


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--work', type=Path, required=True)
    ap.add_argument('--inputs', type=Path)
    args = ap.parse_args()
    work = args.work.resolve()
    doc = run.read_json(work / 'measurements.json.gz')
    run.verify_files(work, doc)
    profiles = run.read_json(work / 'profiles.json.gz')
    path = work / 'sensitivity.json.gz'
    extra = run.read_json(path) if path.exists() else dict(start=run.now(), datasets={})
    for tag in TAGS:
        data, answer, _ = bench.capture(tag, work, args.inputs or work)
        entry = doc['datasets'][tag]
        attempts = extra['datasets'].setdefault(tag, {})
        for index, base in enumerate(profiles['datasets'][tag]):
            trial = attempts.get(str(index), [base])[-1]
            if compare(trial, entry)['accepted']:
                continue
            print(tag, index, base['program'], base['kind'], compare(trial, entry), flush=True)
            kind, program = base['kind'], base['program']
            retries = attempts.setdefault(str(index), [])
            stem = f'check-{tag}-{index}-{len(retries)}'
            record = apple.capture(work, data, answer, work / program, kind, stem, profiles['configs'][kind])
            record['repetition'] = base['repetition']
            retries.append(record)
            run.write_json(path, extra)
            print('repeat', tag, index, compare(record, entry), flush=True)
    extra['finish'] = run.now()
    run.write_json(path, extra)
    filtered(doc, profiles, extra)
    print('OK sensitivity analysis')


if __name__ == '__main__':
    main()
