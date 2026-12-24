#!/usr/bin/env python3
"""Offline audit of the supplementary archive experiments. Never run the test binaries."""
import argparse
import json
from pathlib import Path
import subprocess
import sys
import tempfile

from method import FOUR

HERE = Path(__file__).resolve().parent
STAGES = (
    ('verify', 'summary'), ('access', 'access-summary'), ('addresses', 'address-summary'),
    ('adaptive', 'adaptive-summary'), ('feedback', 'feedback-summary'), ('fold', 'fold-summary'),
    ('reduction', 'reduction-summary'), ('pages', 'pages-summary'), ('timeline', 'timeline-summary'),
    ('traffic', 'traffic-summary'), ('cores', 'core-summary'), ('blocks', 'blocks-summary'),
)
CONFIRMATIONS = (
    ('verify', 'confirmation'), ('verify', 'challenge'), ('adaptive', 'confirmation'),
    ('feedback', 'confirmation'), ('fold', 'confirmation'), ('reduction', 'confirmation'),
    ('pages', 'confirmation'),
)


def recompute(work, lab):
    summaries = {}
    for script, stem in STAGES:
        output = work/(stem+'.json')
        cmd = [sys.executable, '-B', HERE/(script+'.py'), '--json', output]
        if lab and script != 'blocks':
            cmd.extend(['--lab', lab])
        subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL)
        if output.read_bytes() != (HERE/output.name).read_bytes():
            raise ValueError('Recalculated summary differs from '+stem)
        summaries[script] = json.loads(output.read_bytes())
        print('OK', output.name, flush=True)
    subprocess.run([sys.executable, '-B', HERE/'short.py'], check=True)
    return summaries


def rows(summaries):
    # Calculate the comparison again from the medians. The fastest C is
    # selected independently per dataset, never across timing sessions.
    for stage,key in CONFIRMATIONS:
        for tag in ('tools','sdk'):
            item = summaries[stage][key][tag]
            programs = item['metrics']
            n = 6*len(programs)
            name = item['fastest_c']
            elapsed = programs['second']['ms']
            baseline = programs[name]['ms']
            if item['ratio'] != baseline/elapsed or item['sensitivity']['runs'] != n*len(programs):
                raise ValueError('Inconsistent medians or round count in '+stage)
            lower,upper = item['interval']
            yield [stage,tag,n,elapsed,baseline,baseline/elapsed,lower,upper,
                   item['sensitivity']['wins'],name,programs]


def confirm_readme(summaries, text):
    lines = text.splitlines()
    previous = set(FOUR)
    for stage,tag,n,elapsed,baseline,ratio,lower,upper,wins,name,metrics in rows(summaries):
        label = {'tools':'工具链','sdk':'SDK'}[tag]
        tail = (f' {n} | {label} | {elapsed:.4f} | {baseline:.4f} | {ratio:.4f} | '
                f'{lower:.4f}–{upper:.4f} | {wins}/{n} |')
        if sum(line.endswith(tail) for line in lines) != 1:
            raise ValueError('README confirmation mismatch '+tail)
        if stage=='pages':
            missing = previous.difference(metrics)
            if missing:
                raise ValueError('Last confirmation omitted earlier C controls '+str(sorted(missing)))
            goal = baseline/2
            prior = metrics['final3/jal-prior']['ms']
            headline = (f'| {label} | {prior:.4f} | {elapsed:.4f} | {baseline:.4f} | '
                        f'{ratio:.4f} | {goal:.5f} | {1000/goal:.1f} |')
            if lines.count(headline) != 1:
                raise ValueError('README headline mismatch '+headline)
        else:
            previous.add(name)
        print(f'{stage:10s} {tag:5s} {n:3d} rounds  Jalium {elapsed:.4f} ms  C {baseline:.4f} ms  '
              f'C/J {ratio:.4f}  target <= {baseline/2:.5f} ms  {name}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--lab', type=Path, help='Also verify all packaged executable digests')
    mode.add_argument('--summary-only', action='store_true',
                      help='Check the published medians and report without replaying measurements')
    args = parser.parse_args()
    if args.summary_only:
        print('Checking published summaries only. No raw measurements were replayed.')
        summaries = {script: json.loads((HERE/(stem+'.json')).read_bytes()) for script, stem in STAGES}
    else:
        if not (HERE/'results.json.gz').is_file():
            parser.error('Full audit needs local measurement archives including results.json.gz. '
                         'Use --summary-only to check the published tables.')
        with tempfile.TemporaryDirectory(prefix='jal-archive-audit-') as folder:
            summaries = recompute(Path(folder), args.lab.resolve() if args.lab else None)
    confirm_readme(summaries, (HERE/'README.md').read_text(encoding='utf-8'))


if __name__ == '__main__':
    main()
