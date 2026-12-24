from pathlib import Path
import subprocess
from sweep import t
template=Path('benchmarks/resident/plan.c').read_text()


def mk(name,head,body='counter(data+i,hi-i,job->count);',chunk=22,flags=(),asm='',w=3,share=True,edit=None):
    src=template
    i=src.index('    _Alignas(128) uint32_t banks')
    j=src.index('\n}',i)
    code=(f'if (hi-i>=262144) (void)madvise((void*)(data+i),hi-i,{w});\n    ' if w else '')+body
    src=head+'\n'+src[:i]+'    '+code+src[j:]
    if share:src=src.replace('MAP_PRIVATE','MAP_SHARED')
    if edit:src=edit(src)
    f=t/(name+'.c');f.write_text(src)
    files=[f]
    if asm:
        q=t/(name+'.s');q.write_text(asm);files.append(q)
    subprocess.run(['clang','-std=c11','-O3','-mcpu=native','-flto','-DNDEBUG','-Wall','-Wextra','-Werror','-DIO=2','-I',t/'final3',f'-DCHUNK={1<<chunk}',*flags,*files,'-o',t/name],check=True)
