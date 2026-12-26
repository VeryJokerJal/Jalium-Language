"""End-to-end known solutions for examples/standard/solve. Python 3.9+, no dependencies."""

import argparse
import cmath
import itertools
import math
import os
from pathlib import Path
import random
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]


def power(n, j, d=1):
    return [d if i == j else 0 for i in range(n)]


def mixed(n, d, rng):
    # Multiply independent equations by a strictly diagonally dominant matrix.
    rhs = [rng.choice([1, -1, -2, 2, 3, -3, 4, -4, 6, -6, 8, -8]) for _ in range(n)]
    matrix = [[rng.randint(-2, 2) for _ in range(n)] for _ in range(n)]
    for i, row in enumerate(matrix):
        row[i] = sum(map(abs, row)) + 2
    rows = [[(a, power(n, j, d)) for j, a in enumerate(row) if a] +
            [(-sum(a*b for a, b in zip(row, rhs)), [0]*n)] for row in matrix]
    roots = [[complex(v)**(1/d)*cmath.exp(2j*math.pi*k/d) for k in range(d)] for v in rhs]
    return rows, list(itertools.product(*roots))


def cyclic(degrees):
    n = len(degrees)
    rows = [[(1, power(n, i, d)), (-1, power(n, (i+1) % n))] for i, d in enumerate(degrees)]
    m = math.prod(degrees) - 1
    roots = [[cmath.exp(2j*math.pi*k*math.prod(degrees[:j])/m) for j in range(n)] for k in range(m)]
    return rows, [[0]*n] + roots


def tilted(n, d, rng, slope):
    # Expand the product of d affine factors of x[i]+slope*x[i+1].
    # The inverse linear map gives the roots without a numerical solver.
    targets = [rng.sample([-3, -2, -1, 1, 2, 3], d) for _ in range(n)]
    rows = []
    for i, values in enumerate(targets):
        row = {(0,)*n: 1}
        for v in values:
            product = {}
            for p, a in row.items():
                for j, b in [(i, 1), ((i+1) % n, slope), (n, -v)]:
                    e = list(p)
                    if j < n:
                        e[j] += 1
                    key = tuple(e)
                    product[key] = product.get(key, 0) + a*b
            row = product
        rows.append([(a, p) for p, a in row.items() if a])
    goals = [[sum(x[(i+j) % n]*(-slope)**j for j in range(n))/(1-(-slope)**n)
              for i in range(n)] for x in itertools.product(*targets)]
    return rows, goals


def chain(n, rng):
    # Build forward using signed exponents. Emit only nonnegative powers
    # and shuffle equations, terms and coordinates independently.
    d = rng.randint(2, 7)
    bound = d
    sign = rng.choice([-1, 1])
    rows = [[(1, power(n, 0, d)), (-sign, [0]*n)]]
    goals = [[cmath.exp(1j*math.pi*(2*j+int(sign < 0))/d)] for j in range(d)]
    for i in range(1, n):
        j = rng.randrange(i)
        q = rng.choice([-2, -1, 1, 2, 3]) if n < 8 or i <= 5 else 1
        if bound*max(q, 1-q) > 256:
            q = 1
        bound *= max(q, 1-q)
        a = rng.choice([-1, 1])
        e = power(n, i)
        if q < 0:
            e[j] = -q
        rows.append([(1, e), (-a, power(n, j, max(q, 0)))])
        for x in goals:
            x.append(a*x[j]**q)
    order = rng.sample(range(n), n)
    rng.shuffle(rows)
    for row in rows:
        rng.shuffle(row)
    rows = [[(a, [e[j] for j in order]) for a, e in row] for row in rows]
    return rows, [[x[j] for j in order] for x in goals]


def affine_cases():
    # Let x[0] = t, x[j] = a[j]+b[j]*t. Replace a power of t in
    # the last row by a product of translated powers of two variables.
    rng = random.Random(339214)
    for n in (2, 3, 4, 8, 16, 64):
        for rep in range(32 if n < 16 else 6):
            a = [0] + [rng.choice([-2, -1, 1, 2]) for _ in range(1, n)]
            b = [1] + [rng.choice([-2, -1, -.5, .5, 1, 2]) for _ in range(1, n)]
            rows = [[(1, power(n, j)), (-b[j], power(n, 0)), (-a[j], [0]*n)] for j in range(1, n)]
            u, v = rng.sample(range(n), 2)
            p, q = rng.randint(1, 3), rng.randint(1, 3)
            sign = rng.choice([-1, 1])
            row = []
            for i in range(p+1):
                for j in range(q+1):
                    coeff = math.comb(p, i)*math.comb(q, j)*(-a[u])**(p-i)*(-a[v])**(q-j)
                    if coeff:
                        e = [0]*n
                        e[u], e[v] = i, j
                        row.append((coeff, e))
            row.append((-sign*b[u]**p*b[v]**q, [0]*n))
            rows.append(row)
            rng.shuffle(rows)
            order = rng.sample(range(n), n)
            t = [cmath.exp(1j*math.pi*(2*k+int(sign < 0))/(p+q)) for k in range(p+q)]
            yield [[(c, [e[j] for j in order]) for c, e in r] for r in rows], [
                [a[j]+b[j]*z for j in order] for z in t]
    circle = [(1, [2,0]), (1, [0,2])]
    line = [(1, [1,0]), (1, [0,1]), (-2, [0,0])]
    yield [circle + [(-2, [0,0])], line], [[1,1]]
    yield [line, circle + [(-1, [0,0])]], [[1+z, 1-z] for z in (1j/math.sqrt(2), -1j/math.sqrt(2))]
    yield [circle + [(-25, [0,0])], [(3, [1,0]), (4, [0,1]), (-25, [0,0])]], [[3,4]]
    yield [circle, [(1, [1,1])]], [[0,0]]
    yield [[(1, [1,1])], circle + [(-4, [0,0])]], [[2,0], [-2,0], [0,2], [0,-2]]
    # Exact integer tangencies and nearby secants on both sides.
    # Dividing the line coefficients by b too early splits a double root.
    for a in range(1, 25):
        for b in range(a, 33):
            n = a*a+b*b
            tangent = [(a, [1,0]), (b, [0,1]), (-n, [0,0])]
            for shift in (0, -1, 1):
                delta = cmath.sqrt(shift/n)
                steps = [delta, -delta] if shift else [0]
                yield [circle + [(-n-shift, [0,0])], tangent], [[a-b*t, b+a*t] for t in steps]


def conic_cases():
    # Two circles with centres t + (a,b) and t - (a,b). Moving the
    # squared radius by one gives real, tangent and non-real intersections.
    rng = random.Random(91105)
    for a in range(0, 14):
        for b in range(max(a, 1), 18):
            n = a*a+b*b
            x, y = rng.randint(-8, 8), rng.randint(-8, 8)
            for shift in (0, 1, -1):
                rows = []
                for s in (-1, 1):
                    u, v = x+s*a, y+s*b
                    rows.append([(1, [2,0]), (1, [0,2]), (-2*u, [1,0]), (-2*v, [0,1]),
                                 (u*u+v*v-n-shift, [0,0])])
                k = cmath.sqrt(shift/n)
                yield rows, [[x-b*z, y+a*z] for z in ([k, -k] if shift else [0])]

    yield from rotated_conics(rng, False)
    yield from rotated_conics(random.Random(91105), True)
    circle = [(1, [2,0]), (1, [0,2])]
    diff = [(1, [2,0]), (-1, [0,2])]
    yield [circle, diff], [[0,0]]
    yield [circle + [(-1, [0,0])], diff + [(-1, [0,0])]], [[-1,0], [1,0]]
    yield [circle + [(-1, [0,0])], circle + [(-4, [1,0]), (3, [0,0])]], [[1,0]]


def rotated_conics(rng, translate):
    # Solve (ax+by)^2 = p and (cx+dy)^2 = q independently in the
    # transformed variables. Include both repeated and complex roots.
    for _ in range(80):
        a, b, c, d = rng.choices([-5, -3, -2, -1, 1, 2, 3, 5], k=4)
        det = a*d-b*c
        if det == 0:
            continue
        h, k = (rng.randint(-3, 3), rng.randint(-3, 3)) if translate else (0, 0)
        for p, q in [(0, 0), (0, 2), (-3, 0), (4, 1), (2, -3), (-1, -1)]:
            rows = [[(u*u, [2,0]), (2*u*v, [1,1]), (v*v, [0,2]),
                     (-2*u*(u*h+v*k), [1,0]), (-2*v*(u*h+v*k), [0,1]), ((u*h+v*k)**2-t, [0,0])]
                    for u, v, t in [(a,b,p), (c,d,q)]]
            up = [cmath.sqrt(p), -cmath.sqrt(p)] if p else [0]
            vq = [cmath.sqrt(q), -cmath.sqrt(q)] if q else [0]
            yield rows, [[h+(d*u-b*v)/det, k+(a*v-c*u)/det] for u in up for v in vq]


def cases():
    yield from affine_cases()
    yield from conic_cases()
    rng = random.Random(242512)
    for n, d, count in [(2,2,12),(2,3,12),(3,2,12),(3,3,8),(4,2,6),(6,2,2),(2,7,2),(2,16,1)]:
        for _ in range(count):
            yield mixed(n, d, rng)
    for ds in [[2,k] for k in range(2,12)] + [[3,3],[5,3],[4,5],[3,3,3],[3,2,4],[4]*4] + [[2]*n for n in range(3,7)]:
        yield cyclic(ds)
    for n, d, count in [(2,2,32),(2,3,16),(3,2,16),(3,3,8),(4,2,8),(4,3,2),(2,5,4)]:
        for _ in range(count):
            yield tilted(n, d, rng, .25)
    for seed in [289201, 919012, 919013]:
        rng = random.Random(seed)
        for slope in [.125, .375, .5, .625, .75]:
            for n, d, count in [(2,4,3),(3,2,4),(4,3,4),(3,4,2),(2,6,3),(6,2,2)]:
                for _ in range(count):
                    yield tilted(n, d, rng, slope)
    rng = random.Random(212250)
    for n in [2, 3, 4, 5, 6, 8, 12, 64]:
        for _ in range(76 if n < 8 else 16 if n < 64 else 2):
            yield chain(n, rng)
    # Branches at x = 0 and repeated roots.
    line = [(1, [1,0]), (1, [0,1]), (-2, [0,0])]
    yield [[(1, [1,1]), (-1, [1,0])], line], [[0,2], [1,1]]
    yield [[(1, [1,1])], line], [[0,2], [2,0]]
    yield [[(1, [2,0])], [(1, [1,0]), (-1, [0,1])]], [[0,0]]
    yield [[(1, [1,0]), (-1, [0,2])], [(1, [0,3])]], [[0,0]]
    yield [[(1, [1,1]), (-1, [0,0])], [(1, [2,0]), (-2, [1,0]), (1, [0,0])]], [[1,1]]


def named_answers(app, rows):
    names = [f"x{j}" for j in range(len(rows))]
    order = []
    lines = []
    for row in rows:
        terms = []
        for a, powers in row:
            term = str(a)
            for name, degree in zip(names, powers):
                if degree:
                    if name not in order:
                        order.append(name)
                    term += "?" + name + (f"^{degree}" if degree > 1 else "")
            terms.append(term)
        lines.append(" + ".join(terms).replace(" + -", " - ") + " = 0")
    text = "\n".join(lines)
    result = subprocess.check_output([app], input=text, text=True, timeout=30)
    answers = []
    for line in result.splitlines():
        pairs = [field.split(" = ") for field in line.split(", ")]
        assert [key for key, _ in pairs] == order, line
        point = {key: complex(value.replace(" ", "").replace("i", "j")) for key, value in pairs}
        answers.append([point[key] for key in names])
    return answers


def check(app, rows, goals):
    n = len(rows)
    data = ["auto", n]
    for row in rows:
        data.append(len(row))
        for a, p in row:
            data.extend([a, *p])
    output = subprocess.check_output([app], input=" ".join(map(str, data)), text=True, timeout=30).split()
    count, attempts, failed = map(int, output[:3])
    bound = math.prod(max(sum(p) for _, p in row) for row in rows)
    assert count == len(goals) and len(output) == 3+2*n*count, (output[:3], len(goals))
    assert 0 <= failed <= attempts-count and attempts <= 2*bound
    points = [[complex(*map(float, output[j:j+2])) for j in range(k, k+2*n, 2)]
              for k in range(3, len(output), 2*n)]
    residual, error = check_points(rows, goals, points)
    return attempts, failed, residual, error


def check_points(rows, goals, points):
    assert len(points) == len(goals), (len(points), len(goals))
    remaining = list(goals)
    residual = error = 0
    for x in points:
        assert all(map(cmath.isfinite, x))
        for row in rows:
            value = sum(a*math.prod(v**e for v, e in zip(x, p)) for a, p in row)
            relative = abs(value)/max(abs(a) for a, _ in row)
            assert relative < 4e-10, relative
            residual = max(residual, relative)
        delta, j = min((max(abs(a-b)/(1+abs(b)) for a, b in zip(x, goal)), i)
                       for i, goal in enumerate(remaining))
        assert delta < 1e-8, (x, delta)
        error = max(error, delta)
        remaining.pop(j)
    return residual, error


def check_limits(app):
    def run(fields, status=0):
        r = subprocess.run([app], input=" ".join(map(str, fields)), text=True,
                           stdout=subprocess.PIPE, timeout=120)
        assert r.returncode == status, (fields[:5], r.returncode, status)
        return [list(map(float, s.split())) for s in r.stdout.splitlines()]

    def flatten(rows):
        return [item for row in rows for item in [len(row), *itertools.chain(*row)]]

    # Check root angles and radii, not just the count and residual.
    for middle in (False, True):
        coeffs = [0]*4097
        coeffs[0], coeffs[4096] = (4 if middle else -1), 1
        if middle:
            coeffs[2048] = -5
        count, *pairs = run(["poly", 4096, *coeffs])
        assert count == [4096] and len(pairs) == 4096
        d = 2048 if middle else 4096
        seen = set()
        for re, im in pairs:
            z = complex(re, im)
            radius = 4 if middle and abs(z) > 1.0003 else 1
            assert abs(z**d - radius) < 2e-11
            seen.add((round(cmath.phase(z)*d/math.tau) % d, radius))
        assert len(seen) == 4096

    n = 64
    rows = [[[1, *power(n, i)], [-(i+1), *power(n, n)]] for i in range(n)]*2
    terms = flatten([row + [[0, *power(n, n)]]*30 for row in rows])
    count, coordinates = run(["complex", n, 128, 256, *([0]*32768), *terms])
    goal = [v for i in range(1, 65) for v in (i, 0)]
    assert count == [1] and len(coordinates) == len(goal)
    assert max(abs(x-y) for x, y in zip(coordinates, goal)) <= 1e-12

    # Fill every output slot, then the last row of the lifted system.
    rows = [[[1, *power(n, 0, 256)], [-1, *power(n, n)]]]
    rows += [[[1, *power(n, i)], [-1, *power(n, 0)]] for i in range(1, n)]
    report, *answers = run(["auto", n, *flatten(rows)])
    assert report == [256, 256, 0] and len(answers) == 256
    for row in answers:
        assert len(row) == 2*n and row == row[:2]*n
        assert abs(complex(*row[:2])**256 - 1) < 2e-12
    assert len({round(cmath.phase(complex(*r[:2]))*256/math.tau) % 256 for r in answers}) == 256
    rows[0][0] = [1, *power(n, 0, 2)]
    padding = [[0, *power(n, 0, 0xffffffff)]]*62
    report, *answers = run(["auto", n, *flatten([row + padding for row in rows])])
    assert report == [2, 2, 0] and sorted(round(p[0]) for p in answers) == [-1, 1]
    for row in answers:
        assert len(row) == 2*n
        assert max(abs(x - (round(row[0]) if i % 2 == 0 else 0)) for i, x in enumerate(row)) < 1e-9
    for fields in (["auto", 65], ["auto", 1, 4097], ["poly", 4097],
                   ["complex", 64, 128, 257], ["auto", 1, 1, 1, 0xffffffff]):
        assert run(fields, 75) == []
    print("ok  degree 4096, 64 variables, 128 rows, 4096 terms, 256 starts or solutions and capacity errors")

    def formula(src, code=0):
        result = subprocess.run([app], input=src, text=True, stdout=subprocess.PIPE, timeout=30)
        assert result.returncode == code, (src[:60], result.returncode, code)
        if code:
            assert not result.stdout
        return result.stdout.splitlines()

    assert formula("?x=3".ljust(65536)) == ["x = 3"]
    assert formula("(" * 256 + "?x" + ")" * 256 + "=3") == ["x = 3"]
    assert formula(";".join(f"?v{j}={j}" for j in range(64))) == [
        ", ".join(f"v{j} = {j}" for j in range(64))]
    # Last physical row of the augmented matrix and last power entry.
    diagonal = [f"?v{j}={j}" for j in range(64)]
    assert formula(";".join(diagonal[::-1]+diagonal)) == [
        ", ".join(f"v{j} = {j}" for j in reversed(range(64)))]
    dense = ["+".join(("2" if i == j else "")+f"?v{j}" for j in range(64))+"=0"
             for i in range(64)]
    assert formula(";".join(dense)) == [", ".join(f"v{j} = 0" for j in range(64))]
    formula(";".join(dense)[:-1]+"1", 75)
    formula(";".join(diagonal*2+["?v0=0"]), 75)
    # Long equal decimal prefixes must cancel before precision is lost.
    prefix = "9"*1151
    assert formula(f"?x+{prefix}3={prefix}2") == ["x = -1"]
    formula(f"?x={prefix}33", 75)
    assert formula("?x=1.00000000000000001; ?x=?x") == ["x = 1.00000000000000001"]
    assert formula("1e-500?x=1e-500") == ["x = 1"]
    for src in ("?x=3".ljust(65537), "(" * 257 + "?x" + ")" * 257 + "=3",
                ";".join(f"?v{j}={j}" for j in range(65)), "?x=1e250*1e250",
                "(?x+?y+1)^128=1;?x=1", "?x^4096?x=0"):
        formula(src, 75)
    roots = formula("?z^4096=1")
    assert len(roots) == 4096
    seen = set()
    for line in roots:
        assert line.startswith("z = ")
        z = complex(line[4:].replace(" ", "").replace("i", "j"))
        assert abs(z**4096 - 1) < 1e-11
        seen.add(round(cmath.phase(z)*4096/math.tau) % 4096)
    assert len(seen) == 4096
    print("ok  symbolic degree, first and last columns, input length, grouping and expansion limits")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--large", action="store_true", help="check the full CLI buffer limits")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="jal-paths-") as folder:
        app = Path(folder)/("solve.exe" if os.name == "nt" else "solve")
        cli = ["powershell.exe", "-NoProfile", "-File", ROOT/"jal.ps1"] if os.name == "nt" else [ROOT/"jal"]
        release = "-Release" if os.name == "nt" else "--release"
        subprocess.run([*cli, "build", "examples/standard/solve", release, "-o", app], cwd=ROOT, check=True)
        total = attempts = failed = worst = error = named_worst = named_error = 0
        for number, (rows, goals) in enumerate(cases(), 1):
            try:
                a, b, r, e = check(app, rows, goals)
                nr, ne = check_points(rows, goals, named_answers(app, rows))
            except Exception:
                print("case", number, "rows", rows)
                raise
            total += len(goals)
            attempts += a
            failed += b
            worst = max(worst, r)
            error = max(error, e)
            named_worst = max(named_worst, nr)
            named_error = max(named_error, ne)
        print(number, "systems,", total, "distinct roots,", attempts, "attempts,", failed, "rejected")
        print("largest scaled complex residual", worst, "largest relative coordinate error", error)
        print("named equations, largest scaled complex residual", named_worst,
              "largest relative coordinate error", named_error)
        if args.large:
            check_limits(app)


if __name__ == "__main__":
    main()
