"""Check symbolic solver output against Python rational arithmetic, with no third-party modules."""
import argparse
from collections import Counter
from fractions import Fraction
import math
import os
from pathlib import Path
import random
import subprocess
import tempfile


ROOT = Path(__file__).resolve().parents[1]


def solve(app, text):
    run = subprocess.run([app], input=text, text=True, capture_output=True, timeout=30)
    assert run.returncode == 0, (text, run.returncode, run.stderr)
    return run.stdout.rstrip()


def reduced(rows, n):
    # Ordinary Gauss-Jordan over Fraction. Normalize each pivot to one.
    matrix = [line[:] for line in rows]
    positions = {}
    for col in range(n):
        rank = len(positions)
        found = next((i for i in range(rank, len(matrix)) if matrix[i][col]), None)
        if found is None:
            continue
        matrix[rank], matrix[found] = matrix[found], matrix[rank]
        pivot = matrix[rank]
        matrix[rank] = [x/pivot[col] for x in pivot]
        for i, line in enumerate(matrix):
            if i != rank and line[col]:
                matrix[i] = [x-line[col]*y for x, y in zip(line, matrix[rank])]
        positions[col] = rank
    if any(line[n] for line in matrix[len(positions):]):
        return None
    return {j: matrix[row] for j, row in positions.items()}


def check_value(actual, expected):
    d = expected.denominator
    for k in (2, 5):
        while d % k == 0:
            d //= k
    # Finite decimals retain every digit. Repeating decimals are rounded
    # to 15 significant places by the solver.
    if d == 1:
        assert actual == expected, (actual, expected)
    else:
        assert abs(actual-expected) <= abs(expected)/10**14, (actual, expected)


def check_family(text, ref, n):
    # Parse the printed affine formulas without executing them. Compare
    # coefficients, including the constant, for all values of the free variables.
    lines = text.splitlines()
    free = [j for j in range(n) if j not in ref]
    assert lines[1:] == (["free "+", ".join(f"?v{j}" for j in free)] if free else [])
    answers = lines[0].split(", ")
    assert len(answers) == len(ref)
    for (idx, goal), field in zip(ref.items(), answers):
        key, expression = field.split(" = ")
        assert key == f"v{idx}"
        if "?" not in expression:
            assert all(goal[j] == 0 for j in free)
            check_value(Fraction(expression), goal[n])
            continue
        divisor = 1
        if expression.startswith("("):
            expression, d = expression[1:].split(")/")
            divisor = Fraction(d)
            assert divisor > 0
        actual = [Fraction(0)]*(n+1)
        actual[idx] = Fraction(1)
        for atom in expression.replace(" - ", " + -").split(" + "):
            if "?v" in atom:
                factor, var = atom.split("?v")
                j = int(var)
                assert j in free
                value = Fraction(factor+"1" if factor in ("", "-") else factor)
                actual[j] -= value/divisor
            else:
                actual[n] += Fraction(atom)/divisor
        assert actual == goal, (actual, goal)


def systems(app, count):
    rng = random.Random(2501126)
    stats = Counter()

    def value():
        if not rng.randrange(3):
            return Fraction(0)
        return Fraction(rng.randint(-20, 20), rng.choice([1, 1, 1, 2, 3, 5, 7, 10, 11, 20]))

    def literal(v):
        if v.denominator in (2, 4, 5, 10, 20, 25) and rng.randrange(2):
            spelling = str(float(v))
            assert Fraction(spelling) == v
            return spelling
        return str(v)

    for case in range(count):
        n, m = rng.randrange(1, 10), rng.randrange(1, 12)
        target = [value() for _ in range(n)]
        rows = []
        for i in range(m):
            if i and rng.randrange(5) == 0:
                previous, scale = rng.choice(rows), value()
                rows.append([x*scale for x in previous])
                continue
            left = [value() for _ in range(n)]
            right = sum(x*y for x, y in zip(left, target)) if case % 4 and any(left) else value()
            rows.append(left+[right])
        lines = []
        for i, line in enumerate(rows):
            # Mention every variable in order, including zero coefficients.
            terms = [literal(v)+f"?v{j}" for j, v in enumerate(line[:-1]) if not i or v]
            lines.append(("+".join(terms) or "0")+"="+literal(line[n]))
        source = ";".join(lines)
        result = solve(app, source)
        ref = reduced(rows, n)
        if ref is None:
            assert result == "no solution", (source, result)
            stats["inconsistent"] += 1
        elif not ref:
            assert result == "all values", (source, result)
            stats["identity"] += 1
        else:
            try:
                check_family(result, ref, n)
            except Exception:
                print(case, source, result)
                raise
            stats["unique" if len(ref) == n else "free"] += 1
    print("ok ", count, "linear systems", dict(stats))


def product(a, b):
    out = [Fraction(0)]*(len(a)+len(b)-1)
    for i, x in enumerate(a):
        for j, y in enumerate(b):
            out[i+j] += x*y
    return out


def expressions(app, count):
    rng = random.Random(7220218)

    def constant(nonzero=False):
        x = rng.randint(-9, 9) or int(nonzero)
        if rng.randrange(4) == 0:
            return [Fraction(x, 100)], f"({x}e-2)"
        if rng.randrange(4) == 0:
            return [Fraction(x, 10)], ("(-." if x < 0 else "(.")+str(abs(x))+")"
        d = rng.choice([1, 1, 2, 3, 5, 7, 11])
        return [Fraction(x, d)], f"({x}/{d})"

    def make(depth):
        if not depth or rng.randrange(7) == 0:
            return ([Fraction(0), Fraction(1)], "?x") if rng.randrange(3) else constant()
        a, x = make(depth-1)
        op = rng.randrange(8)
        if op == 0:
            exponent = rng.randint(0, 3)
            power = [Fraction(1)]
            for _ in range(exponent):
                power = product(a, power)
            return power, f"({x})^{exponent}"
        if op == 1:
            return [-v for v in a], f"--+-({x})"
        if op == 2:
            b, y = constant(True)
            return [v/b[0] for v in a], f"({x}/{y})"
        b, y = make(depth-1)
        if op in (3, 4):
            sign = "+" if op == 3 else "-"
            acc = [Fraction(0)]*max(len(a), len(b))
            for i, v in enumerate(a):
                acc[i] += v
            for i, v in enumerate(b):
                acc[i] += v if sign == "+" else -v
            return acc, f"({x}{sign}{y})"
        mul = ("*", " ", "")[op-5]
        return product(a, b), f"({x}{mul}({y}))"

    for i in range(count):
        poly, expr = make(rng.randint(2, 6))
        expanded = "+".join(f"({v})?x^{j}" for j, v in enumerate(poly) if v) or "0?x"
        x = rng.randrange(-30, 31)
        suffix = ("+0?x=0", "+0?x=1", f"+2?x={2*x}")[i % 3]
        expected = ("all values", "no solution", f"x = {x}")[i % 3]
        source = f"({expr})-({expanded}){suffix}"
        actual = solve(app, source)
        assert actual == expected, (source, actual, expected)
    print("ok ", count, "expanded identities, contradictions and linear remainders")


def statement_cases(size):
    rng = random.Random(93540523)
    nonzero = [i for i in range(-20, 21) if i]

    def numeral(x):
        return f"({x})" if x < 0 else str(x)

    yield "?x +4=2", [-2], False
    yield "?x + 9007199254740993 = 9007199254740992", [-1], False
    yield "?x = 0.3 - 0.2 - 0.1", [0], False
    yield "2?x + 4 = ?x + 10", [6], False
    for i in range(3*size-4):
        a, b, c, d = [rng.choice(nonzero) for _ in range(4)]
        expected = Fraction(d*c-b, a)
        a, b, c, d = map(numeral, (a, b, c, d))
        variants = (
            f"({a}*?x+{b})/{c}={d}",
            f"{d}=({a}?x+{b})/{c}",
            f"-(-?x*{a}-{b})={d}*{c}",
            f"(?x+{b})({a})={d}*{c}+{b}*({a}-1)",
            f"(?x+{b})^2-?x^2-{b}^2+({a}-2*{b})?x={d}*{c}-{b}",
            f".25*({a}?x+{b})=({c})({d})/4",
        )
        yield variants[i % len(variants)], [expected], False
    for _ in range(size):
        while True:
            a, b, c, d = [rng.choice(nonzero) for _ in range(4)]
            if a*d != b*c:
                break
        x, y = rng.choice(nonzero), rng.choice(nonzero)
        eq = (f"{numeral(a)}?x+{numeral(b)}?y={a*x+b*y}; "
              f"{numeral(c)}?x+{numeral(d)}?y={c*x+d*y}")
        yield eq, [x, y], False
    for _ in range(size):
        x, y = sorted(rng.sample(range(-24, 25), 2))
        yield f"(?x-{numeral(x)})(?x-{numeral(y)})=0", [x, y], True


def statements(app, cli, release, folder, size):
    # Compare each interface independently with known values. Order matters
    # for variable bindings but not for the two roots of a quadratic.
    cases = list(statement_cases(size))
    src = Path(folder)/"equations.jal"

    def compare(mode, eq, actual, expected, roots):
        if roots:
            actual.sort()
        assert len(actual) == len(expected) and all(
            math.isclose(x, y, rel_tol=1e-10)
            for x, y in zip(actual, expected)
        ), (mode, eq, actual, expected)

    for start in range(0, len(cases), 32):
        batch = cases[start:start+32]
        functions = []
        for i, (eq, expected, roots) in enumerate(batch):
            rows = solve(app, eq).splitlines()
            fields = [field.split(" = ") for row in rows for field in row.split(", ")]
            keys = ["x", "x"] if roots else ["x", "y"][:len(expected)]
            assert [k for k, _ in fields] == keys and len(rows) == (2 if roots else 1), (eq, fields)
            compare("stdin", eq, [float(v) for _, v in fields], expected, roots)
            if roots:
                body = f"each {eq} {{ print x; }}"
            elif len(expected) == 2:
                body = f"solve {{ {eq}; }} print x; print y;"
            else:
                body = f"{eq}; print x;"
            functions.append(f"test{i}() = {{ {body} 0; }}")
        calls = " ".join(f"do test{i}();" for i in range(len(batch)))
        src.write_text("\n".join(functions)+f"\nmain = {{ {calls} 0; }}\n", encoding="utf-8")
        for flags in ([], [release]):
            run = subprocess.run([*cli, "run", src, *flags], cwd=ROOT, text=True,
                                 capture_output=True, timeout=60)
            assert run.returncode == 0, (start, flags, run.stderr, run.stdout, functions)
            values = list(map(float, run.stdout.splitlines()))
            pos = 0
            for eq, expected, roots in batch:
                end = pos+len(expected)
                compare(flags, eq, values[pos:end], expected, roots)
                pos = end
            assert pos == len(values), (start, flags, values[pos:])
    print("ok ", len(cases), "equations from stdin and both source build modes")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--large", action="store_true")
    parser.add_argument("--statements", action="store_true", help="also run equations as Jalium statements")
    parser.add_argument("--app", type=Path, help="check an existing host executable")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="jal-symbols-") as folder:
        app = args.app.resolve() if args.app else Path(folder)/("solve.exe" if os.name == "nt" else "solve")
        cli = ["powershell.exe", "-NoProfile", "-File", ROOT/"jal.ps1"] if os.name == "nt" else [ROOT/"jal"]
        release = "-Release" if os.name == "nt" else "--release"
        if not args.app:
            subprocess.run([*cli, "build", "examples/standard/solve", release, "-o", app], cwd=ROOT, check=True)
        systems(app, 2500 if args.large else 128)
        expressions(app, 3600 if args.large else 192)
        if args.statements:
            statements(app, cli, release, folder, 160 if args.large else 16)


if __name__ == "__main__":
    main()
