// Black-box checks of the three statement forms using the real compiler.
import { strict as assert } from "node:assert"
import { existsSync, readFileSync } from "node:fs"

const word = "word() = read | read << 8 | read << 16 | read << 24;"
const emit = `emit(n) = {
    write n;
    write n >> 8;
    write n >> 16;
    write n >> 24;
    0;
}`
const formula = "keep (start -> cut) + (frames -> ?) * ticks else 1;"
const manual = `ticks == 0 => 1;
frames > (4294967295 - start) / ticks => 1;
end = start + frames * ticks;
cut > end => 1;
span = end - cut;
span % ticks != 0 => 1;
start -> cut;
frames -> span / ticks;`
const trimSource = body => `${word}
${emit}
main = {
    start := word();
    frames := word();
    ticks = word();
    cut = word();
    ${body}
    do emit(start);
    do emit(frames);
    0;
}`

function pack(values) {
  const data = Buffer.alloc(values.length * 4)
  values.forEach((v, i) => data.writeUInt32LE(v, i * 4))
  return data
}

const limit = 0xffffffff
function compareTrim({ build, execute }) {
  const variants = [manual, formula].map(body => {
    const text = trimSource(body)
    const wasm = build(text, "wasm32")
    const lengths = [body.split("\n").length, body.replace(/\s/g, "").length,
      wasm.length, build(text, "linux-x64").length, build(text, "macos-arm64").length]
    return { wasm, lengths }
  })
  const rows = [
    [100, 15, 4, 112], [100, 15, 4, 113], [100, 15, 4, 161], [100, 15, 4, 160],
    [100, 15, 4, 0], [2, 1, 0, 2], [0, 0, 1, 0], [limit, 0, 1, 0],
    [0, limit, 1, limit], [0, limit, 2, 0], [1, limit, 1, 1], [0, 1, limit, 0],
    [limit, limit, limit, 0], [0, 65536, 65536, 0], [1, 65535, 65537, 1]
  ]
  for (const row of rows) {
    const [s, n, t, cut] = row.map(BigInt)
    const end = s + n * t
    const valid = end <= BigInt(limit) && t > 0n && end >= cut && (end - cut) % t === 0n
    const expected = valid ? [0, pack([Number(cut), Number((end - cut) / t)])] : [1, Buffer.alloc(0)]
    for (const { wasm } of variants) assert.deepEqual(execute(wasm, pack(row)), expected, String(row))
  }
  console.log("ok  trim A/B [lines, nonspace, wasm, linux-x64, macos-arm64] manual / keep",
    ...variants.map(v => v.lengths))
}

// Each row has an explicit success byte and BOTH locals, even on failure.
// Use unbounded arithmetic as an oracle independent of the code generator.
function sweep({ build, execute }) {
  const max = BigInt(limit)
  const fits = v => 0n <= v && v <= max
  const programs = [
    ["(x -> z) + (y -> ?)", (a, b, c) => fits(a+b) && fits(a+b-c) && [c, a+b-c]],
    ["(x -> ?) + (y -> y + z)", (a, b, c) => fits(a+b) && fits(b+c) && a >= c && [a-c, b+c]],
    ["(x -> z) - (y -> ?)", (a, b, c) => a >= b && c >= a-b && [c, c-(a-b)]],
    ["(x -> ?) - (y -> z)", (a, b, c) => a >= b && fits(a-b+c) && [a-b+c, c]],
    ["(x -> z) * (y -> ?)", (a, b, c) => fits(a*b) && c > 0n && a*b % c === 0n && [c, a*b/c]],
    ["(x -> z) ^ (y -> ?)", (a, b, c) => [c, a^b^c]],
    ["(x -> z) + (y -> ?) * 4", (a, b, c) => {
      const end = a + b * 4n
      return fits(end) && end >= c && (end-c) % 4n === 0n && [c, (end-c)/4n]
    }]
  ]
  const values = [0, 1, 2, 3, 4, 65535, 65536, 65537, 2147483648, limit-1, limit]
  const rows = []
  for (const a of values) for (const b of values) for (const c of values) rows.push([a,b,c])
  const input = Buffer.concat(rows.map(row => Buffer.concat([Buffer.of(0), pack(row)])))
  for (const [relation, oracle] of programs) {
    const src = `${word}
${emit}
main [marker = read] = {
    marker == 256 => 0;
    x := word();
    y := word();
    z = word();
    ok = { keep ${relation} else 0; 1; };
    write ok;
    do emit(x);
    do emit(y);
    next read;
}`
    const [result, output] = execute(build(src, "wasm32"), input)
    assert.equal(result, 0)
    assert.equal(output.length, rows.length * 9)
    rows.forEach(([a,b,c], i) => {
      const next = oracle(BigInt(a), BigInt(b), BigInt(c))
      const observed = [output[9*i], output.readUInt32LE(9*i+1), output.readUInt32LE(9*i+5)]
      const expected = next ? [1, ...next.map(Number)] : [0, a, b]
      assert.deepEqual(observed, expected, relation + " on " + [a,b,c])
    })
  }
  console.log("ok ", programs.length * rows.length, "keep results against integer arithmetic")
}

export function verifyRelations(api) {
  const { all, build, check, compile, format, host, run, source } = api
  const examples = {
    trim: [
      ["112\n", 0, "112..160 12 frames\n"],
      ["113\n", 0, "rejected 100..160 15 frames\n"],
      ["160", 0, "160..160 0 frames\n"],
      ["4294967295\n", 0, "rejected 100..160 15 frames\n"],
      ["4294967296\n", 65, ""], ["", 65, ""], ["x", 65, ""]
    ],
    reserve: [[[3,6,5], 0, "5 free, 5 held\nrejected 5 free, 5 held\n0 free, 10 held\n"]],
    packet: [["HEADabcdef", 0, "2\n"], ["HEAD", 0, "0\n"],
      ["HE", 65, "invalid packet\n"], ["HEADabcde", 65, "invalid packet\n"]],
    "gcd-edit": [["", 21, ""]]
  }
  for (const [name, cases] of Object.entries(examples)) {
    const text = source(name)
    for (const target of all) {
      const image = build(text, target)
      format(target, image)
      assert.deepEqual(image, Buffer.from(compile(text, target)), name + " " + target)
    }
    const path = "bin/" + name
    if (existsSync(path)) {
      assert.deepEqual(readFileSync(path), build(text, host))
      if (process.platform === "darwin") run("/usr/bin/codesign", "", 0, ["--verify", "--strict", path])
    }
    for (const [input, code, expected] of cases) {
      const data = Buffer.from(input)
      check(text, code, data, expected)
      if (existsSync(path)) assert.equal(run(path, data, code).stdout.toString(), expected)
    }
  }
  console.log("ok  statement examples, all target formats and matching compiler hosts")

  const cases = [
    ["x:=3; y:=4; x->y, y->x; x*10+y;", 43],
    ["x:=2; y:=true; x->x+1, y->x==3; y=>4; x;", 3],
    ["a:=1; b:=2; c:=3; a->b, b->c, c->a; a*100+b*10+c;", 231],
    ["a:=1; b:=2; c:=3; keep (a -> ?) + (b -> c) + (c -> a) else 0; a*100+b*10+c;", 231],
    ["x:=2; y:=3; keep (x -> 9)+(y -> ?) else { keep (x -> ?)+(y -> 1) else 99; 10*x+y; } 0;", 41],
    ["x:=8; y:=2; keep (x -> (x+y)*2) - (y -> ?) else 99; y;", 14],
    ["x:=8; y:=2; keep (x -> x-9)+(y -> ?) else x; 99;", 8],
    ["x:=8; y:=2; keep (x -> 4294967295+1)+(y -> ?) else y; 99;", 2],
    ["x:=1; y:=2; keep (x -> 0) * (y -> ?) else 10*x+y; 99;", 12],
    ["fit 6 == 10 - ?n => n; 99;", 4],
    ["fit ?n - 1 == 4294967295 => n; 99;", 99],
    ["fit 2 * ?n == 3 => 2; true=>9; 0;", 9],
    ["fit (2+3) * ?x + 4 == 54 => { fit ?y * 2 == x => y; 98; } 99;", 5],
    ["fit ?n == 2 * (3 + 4) => n; 99;", 14],
    ["fit ?n * 0 == 0 => 1; 0;", 0],
    ["fit ?n == 4294967295 * 0 => n; 1;", 0],
    ["fit 42 == ?n ^ 7 => n; 99;", 45],
    ["fit 1 + ?n * 3 == 1 => n; 0;", 0],
    ["result = { fit ?n == 9 => n; 0; }; n=8; n;", 8],
    ["keep=7; fit=8; keep+fit;", 15],
  ]
  for (const [body, expected] of cases) check("main = { " + body + " }", expected)
  check("keep()=3; fit()=5; main={do keep(); do fit(); keep()+fit();}", 8)
  check("buffer b[1]; main={v=b; x:=1; y:=2; keep (x -> 2)+(y -> ?) else 0; v[0]+y;}", 1)
  check("main={x:=0; y:=2; " + "keep (x -> x)+(y -> ?) else 99; ".repeat(140) + "y;}", 2)
  assert.throws(() => compile(invalidRelations[0][0]), /duplicate update target/)
  console.log("ok  parallel writes, nested rules, scopes, contextual names and scratch reuse")
  const edge = "rule edge(start, frames, ticks) = start + frames * ticks;\n"
  for (const [equation, answer] of [
    ["edge(100, 15, 4) == ?n", 160], ["edge(100, ?n, 4) == 160", 15],
    ["edge(?n, 15, 4) == 160", 100], ["160 == edge(100, 15, ?n)", 4],
    ["edge(100, ?n, 4) == 161", 99], ["edge(100, ?n, 0) == 100", 99]
  ]) {
    check(edge + "main={fit " + equation + " => n; 99;}", answer)
  }
  check("rule plus(a,b)=b+a; rule triple(x)=x*3; main={fit plus(triple(?n),4)==19 => n; 99;}", 5)
  check("rule diff(a,b)=a-b; main={fit diff(10,?n)==3 => n; 99;}", 7)
  check("rule total(a,b)=a+b; main={a:=4; b:=5; keep total(a -> b, b -> ?) else 99; 10*a+b;}", 54)
  check("rule plus(a,b)=a+b; main={a:=2; b:=4; keep plus(a -> plus(a,1), b -> ?) else 99; 10*a+b;}", 33)
  // A rule disappears completely. Both forms must encode the same instructions.
  const inlined = source("trim").replace(edge, "")
    .replace("edge(start -> cut, frames -> ?, ticks)", "(start -> cut) + (frames -> ?) * ticks")
    .replace("edge(start, frames, ticks)", "start + frames * ticks")
  assert(!inlined.includes("edge("))
  for (const target of all) assert.deepEqual(build(source("trim"), target), build(inlined, target))
  console.log("ok  named rules, four directions, nested use and byte-for-byte inlining")
  sweep(api)
  compareTrim(api)
}

export const invalidRelations = [
  ["main={x:=1; x->2, x->3; x;}", "duplicate update target"],
  ["main={x=1; x->2; x;}", "read-only binding"],
  ["main={x:=1; x->true; x;}", "type mismatch"],
  ["main={x:=1; x - > 2; x;}", "expected identifier"],
  ["main={x:=1; x->read; x;}", "without calls"],
  ["f()=2; main={x:=0; x->f(); x;}", "without calls"],
  ["buffer a[4]; main={x:=0; x->a[read]; x;}", "without calls"],
  ["main={ x:=1; y:=2; keep (x -> ?) + (y -> ?) else 0; 0; }", "exactly one ?"],
  ["main={ x:=1; y:=2; keep (x -> 1) + (y -> 2) else 0; 0; }", "exactly one ?"],
  ["main={ x:=1; keep (x -> ?) else 0; 0; }", "needs a replacement"],
  ["main={ x:=1; keep (x -> 2) + (x -> ?) else 0; 0; }", "duplicate update target"],
  ["main={ x:=1; y:=2; keep x + (x -> 2) + (y -> ?) else 0; 0; }", "use each target once"],
  ["main={ x:=1; y:=2; keep (x -> ?) + (y -> 3) - x else 0; 0; }", "use each target once"],
  ["main={ x:=1; y:=2; keep (x -> 3) + (y -> ?) 0; }", "keep requires else"],
  ["main={ x:=1; y:=2; keep (x -> read) + (y -> ?) else 0; 0; }", "relations accept u32"],
  ["main={ x:=1; y:=2; keep (x -> 1 / 2) + (y -> ?) else 0; 0; }", "relations accept u32"],
  ["main={ x:=1; y=2; keep (x -> 1) + (y -> ?) else 0; 0; }", "read-only binding"],
  ["main={ fit ?a + ?b == 6 => 0; 0; }", "exactly one ?"],
  ["main={ fit ?a == ?b => 0; 0; }", "exactly one ?"],
  ["main={ fit 3 == 3 => 0; 0; }", "exactly one ?"],
  ["main={fit ?a == 6 => { a->8; a; } 0;}", "read-only binding"],
  ["main={fit ?a == 6 => a; a;}", "unknown name"],
  ["main={x={fit ?a == 6 => a; 0;}; a;}", "unknown name"],
  ["main={ a=2; fit ?a == 6 => 0; 0; }", "duplicate name"],
  ["main={ fit 6 == ?n % 2 => 0; 0; }", "relations accept u32"],
  ["main={ fit 6 = ?n * 2 => 0; 0; }", "fit requires =="],
  ["main={ x:=1; fit (x -> ?) == 2 => 0; 0; }", "expected (variable -> value)"],
  ["main={ fit ?n + 3 == n => 0; 0; }", "unknown name"],
  ["rule f(a,b)=a; main=0;", "every rule parameter exactly once"],
  ["rule f(a)=a+a; main=0;", "every rule parameter exactly once"],
  ["rule f(a)=a+u; main=0;", "rules accept only parameters"],
  ["rule f(a)=a+read; main=0;", "rules accept only parameters"],
  ["rule f(a)=f(a); main=0;", "rules accept only parameters"],
  ["rule f(a)=a; main=f(1);", "inside fit or keep"],
  ["rule f(a,b)=a+b; main={fit f(?x) == 1 => 0;0;}", "argument count"],
  ["rule f(a)=a; main={fit f(?x,2) == 1 => 0;0;}", "argument count"],
  ["rule f(a)=a; main={fit f() == ?x => 0;0;}", "argument count"],
  ["rule f(a,a)=a; main=0;", "duplicate name"],
  ["rule f(a)=a; 7 = 5; main=0;", "expected identifier"],
  ["rule pair(a,b)=a+b; main={x:=1; keep pair(x -> 2, x -> ?) else 0;0;}", "duplicate update target"],
  ["rule pair(a,b)=a+b; main={x:=1; y:=2; keep pair(x -> ?, y -> x)+x else 0;0;}", "use each target once"],
  ["rule difference(a,b)=a-b; main={fit difference(?a,?b) == 2 => 0;0;}", "exactly one ?"],
  ["rule f(a)=a; main={a:=0; a->f(1); a;}", "inside fit or keep"],
  ["main={fit ?x" + " + 1".repeat(145) + " == 0 => 0; 1;}", "compiler limit"],
  ["main={fit " + "(".repeat(135) + "?x" + ")".repeat(135) + " == 0 => 0; 1;}", "nesting limit"],
]
