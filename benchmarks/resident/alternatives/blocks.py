#!/usr/bin/env python3
"""Quantify exact aligned reuse while reproducing the complete archive output."""
import argparse
from pathlib import Path
import subprocess
import sys
import tempfile

sys.dont_write_bytecode=True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent/'counters'))
import bench
import run
import timeline
from method import TAGS, require

SIZES = (16,32,64,256,4096,16384,1048576)
FLAGS = list(bench.FLAGS)+['-DIO=2','-DCHUNK=134217728','-DPARALLEL=0']


def program():
    src = (HERE.parent/'plan.c').read_text().replace('MAP_PRIVATE','MAP_SHARED')
    start = src.index('static void count_range')
    end = src.index('int main(void)',start)
    return (src[:start]+(HERE/'blocks.h').read_text()+'\n'+src[end:]).encode()


def images(work):
    src=work/'aligned.c'
    src.write_bytes(program())
    builds={}
    for n in SIZES:
        exe=work/str(n)
        subprocess.run(['clang',*FLAGS,'-DWIDTH='+str(n),src,'-o',exe],check=True,timeout=120)
        builds[str(n)]=bench.sha(exe)
    return builds


def collect(work,inputs):
    doc=dict(environment=run.environment('clang'),flags=FLAGS,source=bench.digest(program()),
             builds=images(work),datasets={})
    for tag in TAGS:
        path,ref,orig=bench.capture(tag,work,inputs)
        item=doc['datasets'][tag]=dict(data=orig['dataset']['data_sha256'],
                                       output=bench.digest(ref),rows={})
        for width in doc['builds']:
            with path.open('rb') as f:
                p=subprocess.run([work/width],stdin=f,capture_output=True,timeout=300)
            require(not p.returncode and p.stdout==ref,(tag,width,p.returncode,len(p.stdout)))
            item['rows'][width]=[list(map(int,row.split())) for row in p.stderr.splitlines()]
            print('OK', tag,width,'byte blocks, complete plan',len(ref),flush=True)
    return doc


def validate(doc):
    primary=timeline.primary()
    require(doc['environment']==primary['environment'] and doc['flags']==FLAGS and
            doc['source']==bench.digest(program()),'Measurement sources')
    require(list(doc['builds'])==list(map(str,SIZES)),'Widths')
    result={}
    for tag in TAGS:
        item=doc['datasets'][tag]
        ref=primary['datasets'][tag]['dataset']
        require(item['data']==ref['data_sha256'] and item['output']==ref['output_sha256'] and
                list(item['rows'])==list(doc['builds']),'Manifest')
        result[tag]={}
        for key,rows in item['rows'].items():
            n=int(key)
            require(len(rows)==len(ref['members']),key)
            for i,(rank,fresh,hits,local,prior,first_old,tail,collisions) in enumerate(rows):
                require(rank==i and min(rows[i])>=0 and fresh+first_old==local and
                        first_old<=prior<=hits and (not prior or (i and first_old)) and
                        tail<n and (fresh+hits)*n+tail==ref['members'][i]['bytes'],(tag,n,i))
            _,fresh,hits,local,prior,first_old,tail,collisions=map(sum,zip(*rows))
            require((fresh+hits)*n+tail==1<<30,'Array coverage')
            result[tag][key]=dict(unique=fresh*n, tails=tail, duplicates=hits*n,
                                   within=(fresh+hits-local)*n, from_prior_files=first_old*n,
                                   matching_earlier_file=prior*n, collisions=collisions)
            print(tag,n,'repeated MiB',round(hits*n/2**20,3),'within',round((hits-first_old)*n/2**20,3))
    return result


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--record',action='store_true')
    parser.add_argument('--replay',action='store_true')
    parser.add_argument('--source',type=Path,default=HERE/'blocks.json.gz')
    parser.add_argument('--inputs',type=Path)
    parser.add_argument('--json',type=Path)
    args=parser.parse_args()
    if args.record or args.replay:
        with tempfile.TemporaryDirectory(prefix='jal-blocks-') as tmp:
            record=collect(Path(tmp),args.inputs)
        if args.record:
            require(not args.source.exists(),'New recording path required')
            run.write_json(args.source,record)
        if args.replay:
            require(record==run.read_json(args.source),'Changed counts or programs')
    summary=validate(run.read_json(args.source))
    if args.json:
        run.write_json(args.json,summary)
