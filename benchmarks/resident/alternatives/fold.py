#!/usr/bin/env python3
"""Full 1 GiB archive tests for unordered pair keys, carry policy and Accelerate."""
import argparse
from contextlib import contextmanager
import json
from pathlib import Path
import random
import shutil
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent/'counters'))
import apple
import bench
import compact
import eventmap
import fold_checks
import method
import run
import symmetric
import timeline
import verify
from method import require, TAGS, CURRENT

SEED = 815461
FOLDS = dict(symmetric.candidates())
C_FOLDS = {'C'+k[1:]:v for k,v in FOLDS.items()}
LIBRARY = dict(symmetric.vimage_controls())
EXPERIMENTS = list(FOLDS)+list(C_FOLDS)+list(LIBRARY)
JAL = [CURRENT,'final3/jal-prior',compact.NAME,'byte64k160x0r1s0','lead8a8n1s1']
ANCHORS = ['Jfold0p1920x0r1','Jfold2p0x1r1','Jfold2p1920x1r1','Cfold2p1920x1r1']
GROUPS = ('issue','memory','stalls')
ISSUE = ['INST_BRANCH','INST_BRANCH_TAKEN','INST_BRANCH_COND',
         'BRANCH_COND_MISPRED_NONSPEC','INST_SIMD_ALU_VEC','RETIRE_UOP']


@contextmanager
def events():
    prior = apple.EVENTS
    apple.EVENTS = dict(issue=ISSUE,memory=prior['memory'],stalls=prior['stalls'])
    try:
        yield
    finally:
        apple.EVENTS = prior


def references():
    # No timing information from this experiment enters the control list.
    # Keep all winners of the six prior confirmations on these two inputs.
    hashes = {}
    selection = []
    recent = []
    for file, report, stages in [
            ('results','summary',('confirmation','challenge')),
            ('adaptive','adaptive-summary',('confirmation',)),
            ('feedback','feedback-summary',('confirmation',))]:
        previous = run.read_json(HERE/(file+'.json.gz'))
        summary = run.read_json(HERE/(report+'.json'))
        for k,h in previous['programs']['hashes'].items():
            require(hashes.setdefault(k,h)==h, 'Mismatched prior executable '+k)
        for stage in stages:
            for tag in TAGS:
                trials = previous[stage]['datasets'][tag]['rows'][2:]
                metrics = method.stats(r for row in trials for r in row)
                best = min((k for k in metrics if verify.is_c(k)),key=lambda k:(metrics[k]['ms'],k))
                require(best==summary[stage][tag]['fastest_c'], 'Changed C control')
                selection.append(best)
                if file=='feedback':
                    recent.append(best)
    names = list(dict.fromkeys(JAL + method.FOUR + selection))
    sensors = list(dict.fromkeys([CURRENT,compact.NAME] + ANCHORS + recent))
    return {k:hashes[k] for k in names},sensors


def screen(controls, rows, experiments=EXPERIMENTS):
    names = list(controls)+experiments
    require(len(names)==len(set(names)) and len(rows)==24*len(names),'Screen size')
    rng = random.Random(33248)
    result = {}
    pos = 0
    for tag in TAGS:
        vals = []
        for i in range(12):
            rng.shuffle(names)
            for k in names:
                t,j,v = rows[pos]
                pos += 1
                require((t,j,v['program'])==(tag,i,k),'Screen schedule')
                method.validate_sample(v)
                if i>=2:
                    vals.append(v)
        result[tag] = method.stats(vals)
    return result


def finalists(controls,scores):
    selected = list(dict.fromkeys(list(controls)+ANCHORS))
    # Each method and language gets a place. Minimize worst relative
    # time across the inputs. Fill the rest alternately from each input.
    def loss(k):
        return max(scores[t][k]['ms']/scores[t][CURRENT]['ms'] for t in TAGS)
    for group in [FOLDS,C_FOLDS]:
        for layout in range(3):
            best = min((k for k,v in group.items() if v[0]==layout),key=lambda k:(loss(k),k))
            if best not in selected:
                selected.append(best)
    selected.append(min(LIBRARY,key=lambda k:(loss(k),k)))
    require(len(selected)<=28,'Too many mandatory controls')
    for i in range(28-len(selected)):
        tag = TAGS[i%2]
        selected.append(min((k for k in EXPERIMENTS if k not in selected),
                            key=lambda k:(scores[tag][k]['ms'],k)))
    return selected


def unitcheck(lab, registry):
    require(list(registry)==EXPERIMENTS, 'Candidate list')
    for k,detail in registry.items():
        require(bench.sha(lab/k)==detail['sha256'], k)
        if k in FOLDS:
            require(bench.sha(lab/(k+'-compiler'))==detail['compiler'], k)
            require(bench.sha(lab/(k+'.s'))==detail['assembly'], k)
        else:
            require(bench.sha(lab/(k+'.c'))==detail['source'], k)


def prepare(lab):
    path = lab/'fold.json'
    if not path.exists():
        run.write_json(path,symmetric.build(lab,lab))
    registry = run.read_json(path)
    unitcheck(lab,registry)
    print('OK',len(registry),'new applications',flush=True)
    return registry


def replay(lab, inputs, registry, with_registers=True, *, variants=FOLDS, emitter=symmetric, make_source=None):
    from importlib.util import module_from_spec, spec_from_file_location
    meta = spec_from_file_location('abi', lab/'abi.py')
    abi = module_from_spec(meta)
    meta.loader.exec_module(abi)
    def encode(s):
        import struct
        return ''.join(f'    do word32(0x{op:08x});\n'
                       for op, in struct.iter_unpack('<I',symmetric.assemble(s)))
    src = ''.join(p.read_text() for p in sorted((bench.PROJECT/'compiler/self').glob('*.jal')))
    with tempfile.TemporaryDirectory(prefix='jal-fold-replay-') as folder:
        work = Path(folder)
        data = [bench.capture(tag,work,inputs)[:2] for tag in TAGS]
        def check_image(path):
            for inp, ref in data:
                with inp.open('rb') as f:
                    v = subprocess.run([path],stdin=f,capture_output=True,timeout=90)
                require(v.returncode==0 and v.stdout==ref and not v.stderr,
                        (path.name, v.returncode,len(v.stdout)))
        for k in registry:
            check_image(lab/k)
            if with_registers and k in variants:
                compiler = (make_source(src,variants[k]) if make_source else
                            emitter.lower(src,emitter.generate(*variants[k])))
                require(bench.digest(compiler.encode())==registry[k]['source'],k)
                guarded = abi.wrapped(compiler,encode)
                bench.jal(bench.PROJECT/'bin/jalc',guarded.encode(),work/'compiler')
                checked = bench.jal(work/'compiler',(HERE.parent/'plan.jal').read_bytes(),work/'probe')
                require(bench.digest(checked) != registry[k]['sha256'], 'Missing register check')
                check_image(work/'probe')
        print('OK',len(registry),'complete applications and',
              len(variants) if with_registers else 0,'register probes on both inputs',flush=True)


def record(lab, path):
    sys.path.insert(0,str(lab))
    import study
    import probes3
    require(study.t == lab and probes3.t == lab, 'Lab path')
    ref = study.official
    require(ref['environment']==run.environment('clang'),'Environment')
    controls,sensors = references()
    print('Retained',list(controls),'sensors',sensors,flush=True)
    require(study.sources(controls)==controls,'Previous controls')
    for tag in TAGS:
        study.data(tag)
    registry = prepare(lab)
    names = list(controls)+EXPERIMENTS
    hashes = study.sources(names)
    trials = lab/'fold-screen.jsonl'
    if not trials.exists():
        fold_checks.check(lab)
        replay(lab,lab,registry)
        probes3.measure(names,'fold-screen',10)
    rows = [json.loads(v) for v in trials.read_bytes().splitlines()]
    selected = finalists(controls,screen(controls,rows))
    print('Finalists',selected,flush=True)
    if not (lab/'fold-trial.json.gz').exists():
        study.newtime(selected,'fold-trial',SEED)
    if not (lab/'fold-fixed.json.gz').exists():
        study.fixed(selected,'fold-fixed')
    with events():
        catalog = eventmap.catalog()
        eventmap.verify(catalog)
        configs = {k:v for k,v in apple.configurations().items() if k in GROUPS}
        original = study.original
        try:
            study.original = dict(original,configs=configs)
            study.profile(sensors,'fold',groups=GROUPS)
        finally:
            study.original = original
    profiles = study.readfile('fold-profiles')
    profiles['configs'] = configs
    require(study.sources(names)==hashes,'Changed applications')
    doc = dict(environment=ref['environment'],compiler=ref['compiler_sha256'],
               inputs={t:{f:d['dataset'][f] for f in ('data_sha256','output_sha256')}
                       for t,d in ref['datasets'].items()},
               programs=dict(hashes=hashes,registry=registry), screen=rows,
               confirmation=study.readfile('fold-trial'),fixed=study.readfile('fold-fixed'),
               profiles=profiles,events=catalog,reference_sha256=bench.sha(lab/'fold-fixed.json.gz'))
    run.write_json(path,doc)


def validate(doc, lab):
    ref = timeline.primary()
    require(doc['environment']==ref['environment'] and doc['compiler']==ref['compiler_sha256'],
            'Environment')
    for tag in TAGS:
        for key in ('data_sha256','output_sha256'):
            require(doc['inputs'][tag][key]==ref['datasets'][tag]['dataset'][key],key)
    controls,sensors = references()
    registry = doc['programs']['registry']
    require(list(registry)==EXPERIMENTS,'Methods')
    hashes = doc['programs']['hashes']
    require(hashes=={**controls,**{k:v['sha256'] for k,v in registry.items()}},'Builds')
    if lab:
        require(run.read_json(lab/'fold.json')==registry,'Candidate hashes')
        require(bench.sha(lab/'fold-fixed.json.gz')==doc['reference_sha256']
                and run.read_json(lab/'fold-fixed.json.gz')==doc['fixed'],'Fixed reference')
        unitcheck(lab,registry)
        for k,h in controls.items():
            require(bench.sha(lab/k)==h,k)
    scores = screen(controls,doc['screen'])
    print('OK',len(doc['screen']),'screening launches including warm-ups')
    selected = finalists(controls,scores)
    report = verify.check_schedule(doc,scores,[('confirmation',selected,SEED)])
    report.update(verify.check_fixed(doc,[('fixed','confirmation')]))
    with events():
        eventmap.verify(doc['events'])
        report['profiles'] = verify.check_profiles(doc,sensors,GROUPS)
    report.update(screens=scores,sensors=sensors,controls=list(controls))
    return report


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--lab',type=Path)
    p.add_argument('--source',type=Path,default=HERE/'fold.json.gz')
    p.add_argument('--json',type=Path)
    p.add_argument('--record',action='store_true')
    p.add_argument('--rebuild',action='store_true')
    p.add_argument('--replay',action='store_true')
    p.add_argument('--inputs',type=Path)
    a = p.parse_args()
    lab = a.lab.resolve() if a.lab else None
    if a.record:
        require(lab and not a.source.exists(), 'Choose a new trial file')
        record(lab,a.source)
    doc = run.read_json(a.source)
    report = validate(doc,lab)
    if a.rebuild:
        require(lab,'Specify --lab')
        with tempfile.TemporaryDirectory(prefix='jal-fold-rebuild-') as tmp:
            require(symmetric.build(lab,Path(tmp))==doc['programs']['registry'],'Rebuild')
        print('OK reconstructed',len(EXPERIMENTS),'images')
    if a.replay:
        require(lab,'Specify --lab')
        fold_checks.check(lab)
        replay(lab,a.inputs,doc['programs']['registry'])
    for tag,v in report['confirmation'].items():
        print(tag,v['fastest_c'],v['ratio'],v['interval'])
        for k,x in sorted(v['metrics'].items(),key=lambda p:p[1]['ms']):
            print(tag,k,x['ms'],'ms',round(x['rss'],2),'MiB')
    if a.json:
        run.write_json(a.json,report)


if __name__=='__main__':
    main()
