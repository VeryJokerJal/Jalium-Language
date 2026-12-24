import struct
from sweep import asm, build, t, words
import random,json
base=(t/'second.jal').read_text()


def replace(fn,needle,new):
    assert fn.count(needle)==1,(needle,fn.count(needle))
    return fn.replace(needle,new)


def newadvice(fn,n):
    # The first three existing workers prepopulate mapped pages.
    if n==3:return fn
    a=fn.index('armHistogramAdvise() = {')
    b=fn.index('// One dispatch',a)
    g=fn[a:b]
    g=replace(g,'0xf100_0c3f',hex(0xf100003f+(n<<10)))
    g=replace(g,'0x914c_0108',hex(0x91400108+(n<<18)))
    return fn[:a]+g+fn[b:]


def permute(fn,code,literals=[]):
    site='    mixed = position();\n'
    assert fn.count(site)==1
    if code:fn=replace(fn,site,site+'\n'+words(asm(code)))
    if literals:
        prep='    keys = position(); do word32(0);'
        endk='    do armHistogramDeltaCompare(compare);'
        for v,pattern in literals:
            assert len(pattern)==16
            fn=replace(fn,prep,prep+f'\n    route{v} = position(); do word32(0);')
            seq=struct.unpack('<4I',bytes(pattern))
            fn=replace(fn,endk,f'    do image32(route{v},{hex(0x9c000000+v)}+(position()-route{v})*8);\n'+words(['%08x'%x for x in seq])+endk)
    return fn


def variations():
    for rule in ['zip','uzp','trn']:
        for rev in [0,8,16,32,64]:
            if rev and rule!='zip':continue
            for cross in [0,1]:
                if rule!='zip' and cross:continue
                for alt in ([0,1] if rule=='zip' and not cross else [0]):
                    code=''
                    for i,(x,y) in enumerate([(0,1),(2,3)] if not cross else [(0,2),(1,3)]):
                        if rev==8:code+=f'ext v{y}.16b,v{y}.16b,v{y}.16b,#1\n'
                        if rev>8:code+=f'rev{rev} v{y}.16b,v{y}.16b\n'
                        if alt and i:x,y=y,x
                        for l in (1,2):
                            code+=f'{rule}{l} v{20+2*i+l-1}.16b,v{x}.16b,v{y}.16b\n'
                    for i in range(4):code+=f'mov v{i}.16b,v{20+i}.16b\n'
                    yield f'x{rule}r{rev}c{cross}a{alt}',code,[]
    for ofs in (1,3,5,7):
        for alt in (1,2,3):
            code=''.join(f'ext v{j}.16b,v{j}.16b,v{j}.16b,#{ofs}\n' for j in range(4) if (1<<(j%2))&alt)
            yield f'xrotate{ofs}a{alt}',code,[]
    for mask in (1,3,5,6,9,10,15):
        yield f'xflip{mask}',''.join(f'rev16 v{j}.16b,v{j}.16b\n' for j in range(4) if (1<<j)&mask),[]
    routes=[
        [0,2,1,3,7,5,6,4,8,10,9,11,15,13,14,12],
        [0,3,1,2,7,4,6,5,8,11,9,10,15,12,14,13],
        [0,7,1,6,2,5,3,4,15,8,14,9,13,10,12,11],
        [0,1,3,2,5,4,6,7,9,8,10,11,12,13,15,14],
        [0,4,1,5,2,6,3,7,8,12,9,13,10,14,11,15],
        [0,15,1,14,2,13,3,12,4,11,5,10,6,9,7,8]]
    for i in range(8):routes.append(random.Random(152+i).sample(range(16),16))
    for i,p in enumerate(routes):
        assert sorted(p)==list(range(16))
        code=''.join(f'tbl v{j}.16b,{{v{j}.16b}},v18.16b\n' for j in range(4))
        yield f'xtbl{i}',code,[(18,p)]


def makeall():
    names=[]
    for name,code,lit in variations():
        build(name,permute(base,code,lit));names.append(name)
    (t/'rearrange-names').write_text(' '.join(names))
    return names
