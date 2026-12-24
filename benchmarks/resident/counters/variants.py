"""Front-end for additional C schedules, sharing the original plan and panel bodies."""


def with_peers(s, panels, once):
    # Specialize a copy of the vectorized counter for the group leader.
    # Only the prefix consumed up to the limit participates in the delta.
    primary = panels[panels.index('static inline void resident_count'):]
    primary = once(primary, 'void resident_count', 'void count_group')
    primary = once(primary, 'uint32_t out[restrict static 256]) {', '''uint32_t out[restrict static 256],
                                  const uint8_t **other, uint32_t **tabs,
                                  const unsigned *sizes, unsigned peers) {
    unsigned changes = 0, available = NEAR ? n & ~255u : n;''')
    primary = once(primary, 'uint8x16x4_t raw = vld1q_u8_x4(p+i);',
                   '''uint8x16x4_t raw = vld1q_u8_x4(p+i);
        for (unsigned j=0; j<peers; ++j)
            changes += delta64(raw,vld1q_u8_x4(other[j]+i),tabs[j]);''')
    primary = once(primary, 'i+64<=n;', '''i+64<=available &&
           changes < (NEAR ? 1024+i/32 : LIMIT ? 32+n/4096 : UINT32_MAX);''')
    primary = once(primary, '    for (; i<n; ++i) ++out[p[i]];', '')
    primary = primary.rstrip()[:-1] + '''
    for (unsigned j=0; j<peers; ++j) {
        for (unsigned k=0; k<256; ++k) tabs[j][k] += out[k];
        suffix(other[j]+i,sizes[j]-i,tabs[j]);
    }
    suffix(p+i,n-i,out);
}
'''
    # We use the original panel body with arbitrary nonzero output only
    # after projection. It adds all carries and partial rows to that output.
    s = once(s, '#include "panels.h"', '#include "panels.h"\n#include "delta.h"\n' + primary)
    s = once(s, 'uint32_t lo, hi, file, error;',
             'uint32_t lo, hi, file, error, peers, parent, peer[PEERS];')
    s = once(s, 'unsigned tasks = 0, lo = 0;', 'unsigned tasks = 0, lo = 0, first[members];')
    s = once(s, '        plan[f].raw = hi-lo;', '''        plan[f].raw = hi-lo;
        first[f] = tasks;
        unsigned pivot = f;
        for (unsigned j=0; j<f; ++j) {
            struct job *a = &jobs[first[j]];
            if (group_key(plan[j].raw)==group_key(hi-lo) && !a->parent && a->peers<PEERS) {
                pivot = j;
                break;
            }
        }''')
    s = once(s, '            jobs[tasks++].file = f;', '''            if (pivot!=f && end-lo>=262144) {
                struct job *a = &jobs[first[pivot]+tasks-first[f]];
                a->peer[a->peers++] = tasks;
                jobs[tasks].parent = 1;
            }
            jobs[tasks++].file = f;''')
    return once(s, '    resident_count(data+i,hi-i,job->count);', '''    if (job->parent) return;
    if (job->peers) {
        const uint8_t *inputs[PEERS];
        uint32_t *tables[PEERS];
        unsigned sizes[PEERS];
        for (unsigned j=0; j<job->peers; ++j) {
            struct job *b = &jobs[job->peer[j]];
            inputs[j] = data + b->lo;
            tables[j] = b->count;
            sizes[j] = b->hi - b->lo;
        }
        count_group(data+i,hi-i,job->count,inputs,tables,sizes,job->peers);
        return;
    }
    resident_count(data+i,hi-i,job->count);''')


def extra_flags():
    for width in (8, 16):
        for mb in (1, 4):
            for leaders in (2, 3):
                for peers in (1, 3, 4):
                    for mask in (0, 1):
                        name = f'delta{width}-{mb}m-l{leaders}-p{peers}-m{mask}'
                        flags = [
                            '-DIO=2', '-DPARALLEL=1', f'-DCHUNK={mb<<20}',
                            f'-DLEADERS={leaders}', '-DSPAN=1048576',
                            f'-DWIDTH={width}', f'-DCHECK_RUN={int(peers==3)}',
                            f'-DPEERS={peers}', f'-DMASK={mask}', f'-DLIMIT={int(peers!=4)}']
                        yield name, 'delta', flags + ['-DNEAR=0']
                        if mask:
                            yield name + '-near', 'delta', flags + ['-DNEAR=1']


def with_retirement(code, once):
    marker = 'static void count_range('
    code = once(code, marker, '#include "finish.h"\n'+marker)
    line = '    resident_count(data+i,hi-i,job->count);'
    code = once(code, line, line + '\n    finish((unsigned)rank);')
    if 'count_group(' in code:
        code = once(code, 'sizes,job->peers);', '''sizes,job->peers);
        finish((unsigned)rank);
        for (unsigned j=0; j<job->peers; ++j) finish(job->peer[j]);''')
    return code


def retire_flags():
    for width in (8, 16):
        for mb in (1, 4):
            for leaders in (2, 3):
                for method, name in [(1, 'unmap'), (2, 'protect'), (4, 'replace')]:
                    for window in (16, 32, 64):
                        suffix = f'{width}-{mb}m-l{leaders}-{name}{window}'
                        flags = ['-DIO=2', '-DPARALLEL=1', f'-DCHUNK={mb<<20}', f'-DLEADERS={leaders}',
                                 '-DSPAN=1048576', f'-DWIDTH={width}', '-DCHECK_RUN=0',
                                 f'-DMETHOD={method}', f'-DWINDOW={window<<20}']
                        yield 'panel'+suffix, 'retire', flags
                        yield 'delta'+suffix, 'group', flags + [
                            '-DPEERS=4', '-DMASK=1', '-DLIMIT=0', '-DNEAR=1']
