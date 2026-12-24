"""Selection for extra full-array trials. Keep the original four C winners."""
import random
import statistics as st
from collections import defaultdict

# The launch order and number of timed trials per candidate are fixed within
# each diagnostic screen. Every screen starts with two additional warm-ups.
SCREENS = {
    'wave1': (['win', 'rearrange'], 10),
    'lane2': (['lane'], 10),
    'key2': (['key'], 10),
    'store2': (['store'], 10),
    'accel2': (['accel'], 5),
    'producer1': (['producer'], 10),
    'dict1': (['dict'], 6),
    'byte1': (['byte'], 10),
    'joint1': (['joint'], 10),
    'manual1': (['manual'], 10),
    'low1': (['low'], 10),
    'band1': (['band'], 10),
}
TAGS = ('sdk', 'tools')
CURRENT = 'second'
FIRST = 'final3/c-shared-delta8-1m-l3-unmap64'
OTHER = 'final3/c-shared-panel8-1m-l2-protect32'
CONTROLS = [CURRENT, FIRST, OTHER]
FOUR = [OTHER, FIRST, 'final3/c-shared-panel8-1m-l2-unmap32', 'final3/c-shared-delta16-1m-l3-replace16']
PAGES = ['winW16a32n2g1s3', 'producer64a32n3g0s3', 'lane4l0k224r0']
STAGE_ONE = [CURRENT, 'lane4l0k224r0', 'lane2l0k224r1', 'direct0z0r0', 'extract4o1', 'direct1z1r1',
             'xtbl13', 'xzipr8c1a0', 'winW16a32n2g1s3', 'winW64a32n3g1s5',
             'producer128a32n3g0s4', 'producer64a32n3g0s3'] + FOUR
PMU = [CURRENT, 'lane4l0k224r0', 'direct0z0r0', 'extract4o1']
EXTRA = {
    'lane2': ['xtbl13', 'xtbl10', 'xrotate5a2', 'xzipr8c1a0', 'winW64a32n3g1s5'],
    'producer1': ['winW64a32n3g1s5', 'winW32a16n3g1s5', 'winS4n2'],
    'low1': PAGES,
    'band1': PAGES + ['lead8a8n2s2', 'barrier32n2a16', 'pump8a8n2s1'],
}
EXTRA['byte1'] = EXTRA['joint1'] = ['direct0z0r0', 'lane2l0k224r1', 'lane4l0k224r0',
                                   'extract4o1', 'winW16a32n2g1s3']


def require(test, label):
    if not test:
        raise ValueError(label)


def schedule(key, groups):
    include, n = SCREENS[key]
    base = STAGE_ONE if key == 'manual1' else CONTROLS
    items = sum([groups[k] for k in include], [])
    extra = EXTRA.get(key, [])
    names = list(dict.fromkeys(base + (items + extra if key == 'producer1' else extra + items)))
    rng = random.Random(33248)
    for tag in TAGS:
        for i in range(n + 2):
            rng.shuffle(names)
            for k in names:
                yield tag, i, k


def stats(records):
    programs = defaultdict(list)
    for v in records:
        programs[v['program']].append(v)
    result = {}
    for k, rows in programs.items():
        result[k] = dict(ms=st.median(s['ns'] for s in rows) / 1e6,
                         rss=st.median(s['rss'] for s in rows) / 2**20,
                         major=max(s['major'] for s in rows))
    return result


def validate_sample(v):
    require(min(v['ns'], v['rss']) > 0 and min(v['major'], v['minor']) >= 0, v)


def screen(key, groups, values):
    order = list(schedule(key, groups))
    require(len(values) == len(order), 'Wrong length ' + key)
    for (tag, i, v), row in zip(values, order):
        require((tag, i, v['program']) == row, (key, tag, i, v['program'], row))
        validate_sample(v)
    return {tag: stats(v for t, i, v in values if tag == t and i >= 2) for tag in TAGS}


def select(groups, results):
    # Offer both languages independent time and resident-memory candidates.
    # The comparison to CURRENT only orders the screen. It does not filter
    # timing observations, affect the original trial or alter its roster.
    by_group = {g: results[key] for key, (included, _) in SCREENS.items()
                if key in results for g in included}
    def choices(families, target):
        picked = []
        population = {}
        for family in families:
            values = by_group[family]
            for k in groups[family]:
                population[k] = (max(values[t][k]['ms'] / values[t][CURRENT]['ms'] for t in TAGS),
                                 max(values[t][k]['rss'] for t in TAGS))
            for tag in TAGS:
                best = min(groups[family], key=lambda k: (values[tag][k]['ms'], k))
                if best not in picked:
                    picked.append(best)
        # Fill two slots with the lowest peak RSS by worst corpus among
        # those within 15% of CURRENT on both. Then minimize worst slowdown.
        eligible = [k for k in population if k not in picked and population[k][0] <= 1.15]
        picked += sorted(eligible, key=lambda k: (population[k][1], k))[:2]
        picked += sorted((k for k in population if k not in picked),
                         key=lambda k: (population[k][0], k))
        return picked[:target]
    return ([CURRENT] + choices(['byte', 'joint', 'low'], 9)
            + FOUR + choices(['manual', 'band'], 6))
