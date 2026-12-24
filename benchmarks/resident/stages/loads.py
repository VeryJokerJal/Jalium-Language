"""Untimed load accounting for both native histogram callbacks.

W3 is dead from entry to the projection of a pair job. The four-bank
leaf uses W0..W16, leaving W17 free. Report one u32 to fd 2 per job.
The independent input walk below verifies the multiset, not job order.
"""
import collections
import struct
import subprocess


def once(s, before, after):
    if s.count(before) != 1:
        raise ValueError(f'Expected one site for {before!r}')
    return s.replace(before, after)


def emit(opcodes):
    return ''.join(f'do word32(0x{op}); ' for op in opcodes.split())


def write(reg):
    return emit('d10043ff ' + ('b90003e3' if reg == 3 else 'b90003f1') +
                ' d2800040 910003e1 d2800082 d2800090 d4001001 910043ff')


def trace(source, old):
    def edit(start, end, f):
        nonlocal source
        a = source.index(start)
        b = source.index(end, a)
        source = source[:a]+f(source[a:b])+source[b:]

    def pairs(body):
        body = once(body, 'block = position();', emit('52800003')+'block = position();')
        if old:
            # Initial LDR X7, full LD1 for either classification path,
            # then seven additional scalar loads for non-uniform blocks.
            body = once(body, 'do word32(0xf940_0107);', emit('11002063')+'do word32(0xf940_0107);')
            load = 'do word32(0x4c40_2100);'
            if body.count(load) != 2:
                raise ValueError('Both vector paths must be present')
            body = body.replace(load, emit('11010063')+load)
            for arg in ('true','false'):
                call = f'do armHistogramGroup({arg});'
                body = once(body,call,call+emit('1100e063'))
        else:
            load = 'do word32(0xad40_0500); do word32(0xad41_0d02);'
            body = once(body,load,emit('11010063')+load)
        # W6 is the exact count consumed by the scalar loop.
        tail = 'do word32(0x3400_00e6);'
        body = once(body,tail,emit('0b060063')+tail)
        return once(body,'do armHistogramProject();',write(3)+'do armHistogramProject();')

    def probe(body):
        body = once(body,'do armLiteral(7,256);',emit('11000a31')+'do armLiteral(7,256);')
        return once(body,'check = position();',emit('11040231')+'check = position();')

    def short(body):
        body = once(body,'block = position();',emit('52800011')+'block = position();')
        body = once(body,'batch = position();','batch = position();'+emit('11002231'))
        body = once(body,'do word32(0x3400_00e6);',emit('0b060231')+'do word32(0x3400_00e6);')
        return once(body,'op == 0 => 0;', 'op == 0 => { '+write(17)+'0; }')

    edit('armHistogramPairs() = {','histogramEdge(p,op,dest) =',pairs)
    if old:
        edit('armHistogramBlock() = {','armHistogramBuild(owner,op) =',probe)
    edit('armHistogramCount(op) = {','reserveHistogram(end) =',short)
    return source


def observe(work, data, reference, manifest):
    jobs = []
    for member in manifest['members']:
        n = member['bytes']
        jobs.extend(min(4<<20,n-i) for i in range(0,n,4<<20))
    expected = {'old':[], 'new':jobs}
    # Independent check of previous probe failures, including short tails.
    # Only uniform 64-byte blocks avoid the seven scalar reloads.
    with data.open('rb') as f:
        f.seek(16384)
        for n in jobs:
            block = f.read(n)
            if n >= 262144:
                # Nonoverlapping 64-byte records with all bytes identical.
                runs = sum(block.count(block[i:i+1],i,i+64)==64 for i in range(0,n-63,64))
                count = n + (n//64)*8 + (n//64-runs)*56
            else:
                i = extra = 0
                while n-i >= 256:
                    extra += 2
                    if block[i]==block[i+1] and block.count(block[i:i+1],i,i+256)!=256:
                        extra += 256
                    # Both failed probe paths keep W7 at 256.
                    i += 256
                count = n+extra
            expected['old'].append(count)
    results = {}
    for tag in expected:
        with data.open('rb') as f:
            result = subprocess.run([work/('loads-'+tag)],stdin=f,capture_output=True,check=True,timeout=90)
        seen = [v for v, in struct.iter_unpack('<I',result.stderr)]
        if result.stdout != reference or collections.Counter(seen)!=collections.Counter(expected[tag]):
            raise AssertionError((tag,len(seen),sum(seen),sum(expected[tag])))
        results[tag] = seen
    return results
