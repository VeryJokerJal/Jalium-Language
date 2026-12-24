"""Create a reproducible full-file archive workload and independent reference."""
import collections
import hashlib
import heapq
import os
import struct
from pathlib import Path

GIB = 1 << 30
HEADER = 16384
MAX_MEMBER = 128 << 20
DEFAULT = Path('/Applications/Xcode.app/Contents')
PARTS = ('Developer/Toolchains', 'SharedFrameworks', 'Frameworks', 'Resources/Packages')


def select(root):
    candidates = {}
    for part in PARTS if root == DEFAULT else ('.',):
        for parent, _, names in os.walk(root / part):
            for name in names:
                path = Path(parent) / name
                if path.is_symlink() or not path.is_file():
                    continue
                stat = path.stat()
                if 0 < stat.st_size <= MAX_MEMBER:
                    key = stat.st_dev, stat.st_ino
                    row = stat.st_size, str(path.relative_to(root))
                    if key not in candidates or row < candidates[key]:
                        candidates[key] = row
    left = GIB
    chosen = []
    for size, name in sorted(candidates.values(), key=lambda row: (-row[0], row[1])):
        if size <= left:
            chosen.append((size, name))
            left -= size
            if not left:
                break
    if left or len(chosen) > 256:
        raise ValueError(f'Need exactly 1 GiB in <=256 whole files, got {len(chosen)}, {left} bytes short')
    return chosen


def prepare(root, destination):
    chosen = select(root)
    ends = [len(chosen)]
    data_hash = hashlib.sha256()
    members = []
    reference = bytearray()
    offset = 0
    with destination.open('wb') as stream:
        stream.seek(HEADER)
        for size, name in chosen:
            block = (root / name).read_bytes()
            if len(block) != size:
                raise RuntimeError(f'File changed during capture: {name}')
            stream.write(block)
            ends.append(stream.tell() - HEADER)
            data_hash.update(block)
            counts = collections.Counter(block)
            heap = list(counts.values())
            heapq.heapify(heap)
            bits = 0
            while len(heap) > 1:
                weight = heapq.heappop(heap) + heapq.heappop(heap)
                heapq.heappush(heap, weight)
                bits += weight
            stored = min(size, 1024 + (bits + 7) // 8)
            reference.extend(struct.pack('<260I', size, bits, stored, offset, *(counts[i] for i in range(256))))
            members.append(dict(name=name, bytes=size, sha256=hashlib.sha256(block).hexdigest(),
                                bits=bits, stored=stored, offset=offset))
            offset += (stored + 4095) & -4096
        stream.seek(0)
        stream.write(struct.pack(f'<{len(ends)}I', *ends))
    return bytes(reference), dict(data_sha256=data_hash.hexdigest(), members=members,
                                  output_sha256=hashlib.sha256(reference).hexdigest(),
                                  payload_bytes=GIB, planned_bytes=offset, header_bytes=HEADER)
