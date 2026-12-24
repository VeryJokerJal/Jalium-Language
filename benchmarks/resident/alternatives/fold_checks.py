"""Exact boundary cases for the archive variants. No timing samples."""
from collections import Counter
from pathlib import Path
import heapq
import random
import struct
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent/'counters'))
import bench
import symmetric
from method import require

MiB = 1 << 20


def keys():
    decoded = {}
    for a in range(256):
        for b in range(256):
            k = symmetric.key(a,b,2)
            require(k==symmetric.key(b,a,2),'Ordered key')
            row = 0
            for bit in range(7,-1,-1):
                candidate = row | 1<<bit
                if candidate*(candidate+1) <= 2*k:
                    row = candidate
            col = k-row*(row+1)//2
            value = (min(a,b), max(a,b))
            require((col,row) == value and decoded.setdefault(k,value)==value, 'Key inversion')
    require(sorted(decoded)==list(range(32896)), 'Non-contiguous triangle')


def cases():
    # All directed pairs, antipodes, diagonal carries, alternation,
    # maximum and minimum triangular keys, nonuniform final blocks.
    pairs = b''.join(struct.pack('<H',i) for i in range(65536))
    for d in (pairs, pairs[::-1]):
        yield d*8
    for c in (b'\x00', b'\xff', b'\x00\xff', b'\xff\x00', b'\x01\xff', b'\x80\x81',
              b'\xe0\xe0\xe1\xe1', b'\x00\x00\xe6\xe6', b'\x00\x01\x02\x03'):
        yield c*(MiB//len(c))+b'\x00\xff\x00'
    for size in (4095,4096,4097,32767,32768,32769,61439,61440,61441,65535,65536,65537):
        yield (b'\xf7\x02'*size + b'\x80\x7f'*(MiB//2-size))
    for n in (1,3,7,15,63,64,65,255,256,257,262143,262144,262145,MiB-1,MiB+1):
        yield bytes([n%256])*n
    rng = random.Random(8791)
    block = bytearray(rng.randbytes(MiB+1085))
    for i in range(5):
        block[(i+1)*4093] = 255-i
        yield bytes(block[:MiB+1048+i])
    for i in range(2):
        # Same directory size, quickly exhausted prefix, very common key
        # in the independent suffix.
        yield bytes([i])*513 + bytes([239-i])*(MiB-513)
    yield bytes(256)+bytes([255])*256


def plan(path):
    # Synthetic correctness input only. Leave the rest of the 1 GiB
    # address range sparse. The reference uses individual byte counts
    # and a general min-heap and never calls the pair projector.
    row = bytearray()
    header = bytearray(16384)
    size, offset, count = 0,0,0

    def merge(n, freq):
        nonlocal size, offset, count
        active = [v for v in freq.values() if v]
        heapq.heapify(active)
        bits = 0
        while len(active)>1:
            m = heapq.heappop(active)+heapq.heappop(active)
            heapq.heappush(active,m)
            bits += m
        stored = min(n,1024+(bits+7)//8)
        row.extend(struct.pack('<260I',n,bits,stored,offset,*(freq[i] for i in range(256))))
        offset += (stored+4095) & ~4095
        size += n
        count += 1
        struct.pack_into('<I',header,4*count,size)

    with path.open('xb') as f:
        f.write(header)
        for block in cases():
            f.write(block)
            merge(len(block), Counter(block))
        while size < 1<<30:
            n = min(128*MiB,(1<<30)-size)
            merge(n,Counter({0:n}))
        require(count<=256, 'Case count')
        struct.pack_into('<I',header,0,count)
        f.truncate(size+len(header))
        f.seek(0)
        f.write(header)
    return bytes(row)


def check(lab, names=None):
    keys()
    if names is None:
        names = [k for k,_ in symmetric.candidates()]
        names += [k for k,_,_ in symmetric.c_units(lab)]
    names = names + ['second','Jflow16l3g8s3b1f1','final3/jal-prior']
    with tempfile.TemporaryDirectory(prefix='jal-symmetric-check-') as tmp:
        test = Path(tmp)/'cases'
        ref = plan(test)
        for k in names:
            with test.open('rb') as f:
                v = subprocess.run([lab/k],stdin=f,capture_output=True,timeout=90)
            if v.returncode or v.stdout!=ref:
                mismatch = next((i for i,(x,y) in enumerate(zip(ref,v.stdout)) if x!=y),-1)
                raise ValueError((k,v.returncode,len(v.stdout),mismatch, v.stderr[:128]))
    print('OK',len(names),'applications,',len(ref)//1040,'boundary cases per run, 65536 directional keys')


if __name__=='__main__':
    check(Path(sys.argv[1]).resolve())
