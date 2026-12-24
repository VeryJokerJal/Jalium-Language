"""Build the unchanged archive planner and the additional checksum workload."""
from pathlib import Path
import hashlib
import sys

STAGES = Path(__file__).resolve().parent
sys.path.insert(0,str(STAGES.parent))
import fusion
import loads
from measure import HERE, FLAGS, PROJECT, run, sha, jal
from loads import once

PANEL_FLAGS = {
    f'c-panel{bits}-{mb}m-run{mode}':
        [f'-DWIDTH={bits}',f'-DCHECK_RUN={mode}','-DIO=2','-DPARALLEL=1',f'-DCHUNK={mb<<20}']
    for bits in (8,16) for mb in (1,4) for mode in (0,1)
}


def compilers():
    files = sorted((PROJECT/'compiler/self').glob('*.jal'))
    source = ''.join(f.read_text() for f in files)
    pair = (PROJECT/'compiler/self/77-histogram-pairs.jal').read_text()
    prior = once(source,pair,(STAGES/'previous-pairs.jal').read_text())
    prior = once(prior,'op == 0 => armHistogramShortBlock(); ','')
    prior = once(prior,'when armHistogramFresh(at,cur,table,at+70)', 'when false')
    prior = once(prior,'and armHistogramReuse(at,arg)','and false')
    return source,prior


def checksum_jal(source):
    code = once(source,'plan[266240]', 'plan[267264]').replace('1040','1044')
    return once(code,'        row = f*1044;', '''        sum := 0;
        each j in lo..hi { sum -> sum +% data[j]; }
        row = f*1044;
        plan[row+1040:le32] -> sum;''')


def checksum_c(code):
    # Let C use the same single-scan identity. No redundant byte scan.
    code = once(code,'offset, count[256];','offset, count[256], sum;')
    code = once(code,'== 1040','== 1044')
    return once(code,'        row->bits = cost(row->count);','''        uint32_t sum = 0;
        for (unsigned k=0; k<256; ++k) sum += k*row->count[k];
        row->sum = sum;
        row->bits = cost(row->count);''')


def compile_c(work,cc,name,path,flags):
    run(cc,*flags,path,'-o',work/name)
    return dict(flags=flags,sha256=sha(work/name),unit=path.name,unit_sha256=sha(path))


def make(work, compiler, cc):
    work.mkdir(parents=True,exist_ok=True)
    original = (HERE/'plan.jal').read_text()
    extended = checksum_jal(original)
    (work/'checksum.jal').write_text(extended)
    source,prior = compilers()
    variants,source_hash = fusion.build(work,compiler,cc)
    if source_hash!=hashlib.sha256(source.encode()).hexdigest():
        raise RuntimeError('Compiler source drift')
    run(cc,*FLAGS,HERE/'roundtrip.c','-o',work/'roundtrip')
    previous = work/'previous'
    jal(compiler,prior.encode(),previous)
    no_reuse = work/'no-reuse'
    jal(compiler,once(source,'and armHistogramReuse(at,arg)','and false').encode(),no_reuse)
    programs = {}
    for tag,tool,code in [('jal-old',previous,original),('jal-new',compiler,original),
                          ('sum-old',previous,extended),('sum-new',compiler,extended),
                          ('sum-two-scans',no_reuse,extended)]:
        app = jal(tool,code.encode(),work/tag)
        projection = bytes.fromhex('217965b80618a19b')
        if (projection in app)!=(tag=='sum-new'):
            raise ValueError(f'Unexpected projection {tag}')
        publish = bytes.fromhex('e80309aae603072a000540ad')
        if (publish in app) != (tool!=previous):
            raise ValueError(f'Unexpected join {tag}')
        programs[tag]=dict(sha256=sha(work/tag),source_sha256=hashlib.sha256(code.encode()).hexdigest(),
                           compiler_sha256=sha(tool),target='Rm')
    for tag,code in [('new',source),('old',prior)]:
        tool = work/('trace-'+tag)
        jal(compiler,loads.trace(code,tag=='old').encode(),tool)
        jal(tool,original.encode(),work/('loads-'+tag))
    # Keep all original competitors, including the older I/O strategies.
    old = {k:v for k,v in variants.items() if k.startswith('c-')}
    for key,info in old.items():
        unit = 'alternative.c' if 'translation_unit_sha256' in info else 'plan.c'
        path = (work if unit=='alternative.c' else HERE)/unit
        programs[key]=dict(**info,unit=unit,unit_sha256=sha(path))
    alt = (work/'alternative.c').read_text()
    panels = once(alt,'#include "kernels.h"','#include "panels.h"')
    (work/'panels.h').write_bytes((STAGES/'panels.h').read_bytes())
    (work/'panels.c').write_text(panels)
    for name,opts in PANEL_FLAGS.items():
        programs[name]=compile_c(work,cc,name,work/'panels.c',FLAGS+opts)
    # Build every mapped C strategy with the extra checksum. Selection
    # is independent for each corpus and each workload.
    for name,info in list(programs.items()):
        if not name.startswith('c-') or '-DIO=2' not in info['flags']:
            continue
        unit = info['unit']
        path = (HERE if unit=='plan.c' else work)/unit
        target = work/('sum-'+unit)
        if not target.exists():
            target.write_text(checksum_c(path.read_text()))
        tag = 'sum-'+name
        programs[tag]=compile_c(work,cc,tag,target,info['flags'])
    return programs,source_hash
