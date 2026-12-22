// Whole programs in the definition syntax. The production parser and both
// compiler hosts are the same ones used for the bootstrap language tests.
import { strict as assert } from "node:assert"
import { existsSync, readFileSync } from "node:fs"

const programs = {
  basics: [[[], 0, "21\n231\n"]],
  fibonacci: [[[], 0, "0\n1\n1\n2\n3\n5\n8\n13\n21\n34\n55\n"]],
  pricing: [
    [[], 0, "0\n"], [[100, 50, 10], 0, "173\n"], [[49, 50, 99, 100], 0, "316\n"]
  ],
  inventory: [
    [[3, 6, 5], 0, "5\nrejected\n5\n0\n"], [[8, 1, 0], 0, "0\nrejected\n0\n0\n"],
    [[1], 65, "7\n"]
  ],
  reserve_batch: [
    [[3, 6, 5], 0, "5\n"], [[3, 5], 0, "10\n"], [[], 0, "2\n"], [[255], 0, "2\n"]
  ],
  packets: [
    [[], 0, ""], [[3,65,66,67,198,1,88,0,0,0], 2, ""], [[2,1], 65, ""],
    [[0,0], 1, ""], [[2,255,1,0], 1, ""]
  ]
}

function examples({ all, build, compile, execute, format, host, run, source }) {
  for (const [name, cases] of Object.entries(programs)) {
    const text = source(name)
    const path = "bin/" + name
    for (const target of all) {
      const bytes = build(text, target)
      format(target, bytes)
      assert.deepEqual(Buffer.from(compile(text, target)), bytes, name + " " + target)
      if (existsSync(path) && host === target) assert.deepEqual(readFileSync(path), bytes)
    }
    if (existsSync(path) && process.platform === "darwin") {
      run("/usr/bin/codesign", "", 0, ["--verify", "--strict", path])
    }
    const wasm = build(text, "wasm32")
    for (const [input, code, output] of cases) {
      const data = Buffer.from(input)
      assert.deepEqual(execute(wasm, data), [code, Buffer.from(output)], name)
      if (existsSync(path)) assert.equal(run(path, data, code).stdout.toString(), output)
    }
  }
  console.log("ok  six definition programs on both compiler hosts, all targets and available native runs")
}

// Only used with programs whose whole state is local to a single call.
function runner(bytes) {
  let input, cursor
  const instance = new WebAssembly.Instance(new WebAssembly.Module(bytes), {
    env: { read: () => input[cursor++] ?? 256 }
  })
  return data => {
    input = data
    cursor = 0
    return instance.exports.main() >>> 0
  }
}

function compare({ build, source }) {
  const frames = source("frames")
  const packets = source("packets")
  const parseFrames = runner(build(frames, "wasm32"))
  const parsePackets = runner(build(packets, "wasm32"))
  for (let size = 0; size <= 255; ++size) {
    const data = Array.from({ length: size }, (_, i) => (size * 17 + i * 31) & 255)
    const sum = data.reduce((s, x) => (s + x) & 255, 0)
    const valid = [size, ...data, sum]
    const damaged = [size, ...data, sum ^ 1]
    for (const [input, expected] of [
      [valid, 1], [damaged, 0], [valid.slice(0, -1), 65],
      [valid.slice(0, 1 + (size >> 1)), 65], [[...valid, ...damaged, ...valid], 2]
    ]) {
      assert.equal(parseFrames(input), expected)
      assert.equal(parsePackets(input), expected)
    }
  }
  function stats(text) {
    const code = text.replace(/\/\/.*$/gm, "")
    return [code.split("\n").filter(line => line.trim()).length, code.replace(/\s/g, "").length,
      build(text, "wasm32").length, build(text, "linux-x64").length, build(text, "macos-arm64").length]
  }
  console.log("ok  1280 packet cases [lines, nonspace, wasm, linux-x64, macos-arm64]", stats(frames), stats(packets))

  const gcd = runner(build("gcd(a,b) = { b == 0 => a; next b, a % b; } main = gcd(read, read);", "wasm32"))
  for (let x = 0; x < 256; ++x) for (let y = 0; y < 256; ++y) {
    let a = x, b = y
    while (b) [a, b] = [b, a % b]
    assert.equal(gcd([x, y]), a)
  }
  console.log("ok  all 65536 byte pairs for gcd")
}

// Check the whole token stream, including split operators' operands, CRLF,
// tabs and comments. These variants must have identical output bytes.
function verifySeparators({ all, build, check, compile, source }) {
  const clean = source("basics")
  const oneLine = "gcd(a,b)={b==0=>a;next b,a%b;};main={limit=gcd(1071,462);total[i=1,sum=0]={i>limit=>sum;next i+1,sum+i;};print limit;print total;0;}"
  const tokens = oneLine.match(/[a-z]+|[0-9]+|==|=>|[^a-z0-9 ]/g)
  const spaced = tokens.map((token, i) => ["\t", " \r\n", " // ; }\n\t  ", " "][i % 4] + token).join("")
  for (const target of all) {
    const expected = build(clean, target)
    for (const text of [oneLine, spaced]) {
      assert.deepEqual(build(text, target), expected, target + " changed under reformatting")
    }
  }
  for (const args of [
    ["main =\n42;", 42],
    ["main =\n\t42;", 42],
    ["main = {\n    x = 4;\n      x;\n}", 4],
    ["main = {\n x=1; y=2; \n\t  x+y; }", 3],
    ["main={42}", 42],
    ["  \tmain={42;};", 42],
    ["f(x)=x+1; main = f(41);", 42],
    ["main={s:=0;each i<11{when i%2==0{s->s+i;}}s;}", 30],
    ["main={price=91;fee={price>=100=>0;5;};price+fee;}", 96],
    ["main={x [i=0,s=0]={i==10=>s;next i+1,s+i;}; x;}", 45],
    ["main={x=3;x>2=>{y=x+4;y;};0;}", 7],
    ["main = { when false { } each i < 0 {} 0; }", 0],
    ["main={a:=1;b:=2;a->b,b->a; a*10+b;}", 21],
    ["main = { write \";{}//;\"; // ; ignored\n print \"end;\"; 0; }", 0, [], ";{}//;end;\n"],
    ["buffer b[2]; main = { b[1] -> 21; v = b; v[1] * 2; }", 42],
    ["main={fit 4 + ?n*3 == 19 => {n;}; 0;}", 5],
    ["main={x:=1;y:=5;keep (x -> ?) + (y -> 4) else {9;};x;}", 2],
    ["main={x:=1;y:=5;keep (x -> ?) + (y -> 8) else {x+y;};0;}", 6],
    ["main = {\n    x = {1;}\n    x + 2; }", 3],
    ["main = {\n    x := 0;\n    each i < 4 { x -> x+i; };\n    x; }", 6],
    ["inc(x)=x+1; twice(n)={n*2;} main = { inc(twice(10)); }", 21],
    ["main={ (1+\n  2)*\n14; }", 42],
    ["main\n=\n{\n x// comment ;}\n := 40;\n x// next\n -> x +\n\t 2; x; }", 42],
    ["sum(\n a,\n b\n)\n=\n{\n a + b;\n};main=sum(2,3);", 5],
    ["main={counter := {false=>9;40};counter->counter+2;counter}", 42],
    ["main={write \"\\\";}\";0;}", 0, [], "\";}"],
    ["main [i=0] = {i>1=>i; next i+1;}", 2],
  ]) check(...args)
  assert.throws(() => compile("main={\n  a=1\n  a;\n}"), /line 3: expected ;/)
  console.log("ok  separators, nested braces and equivalent formatting on all targets")
}

export function verifyAnswers(api) {
  verifySeparators(api)
  examples(api)
  compare(api)
  const cases = [
    ["main = 42;", 42],
    ["cube(x) = x*x*x; main = cube(3);", 27],
    ["main = { price = 120; fee = { price >= 100 => 0; 5; } price + fee; }", 120],
    ["triangle(n) [i = 1, sum = 0] = { i > n => sum; next i + 1, sum + i; } main = triangle(10);", 55],
    ["main = { a := 2; b := 3; a -> b, b -> a; a*10+b; }", 32],
    ["main = { write \"hello\\n\"; 0; }", 0, [], "hello\n"],
    ["rule edge(start, frames, ticks) = start + frames*ticks; main = { start := 100; frames := 15; keep edge(start -> 112, frames -> ?, 4) else 1; fit edge(start,frames,4) == ?end => end; 2; }", 160],
    ["main = { fit 4 + ?records*3 == 19 => records; 65; }", 5],
    ["buffer bytes[2]; main = { bytes[1] -> 6; view = bytes; view[1] * 7; }", 42],
    ["main = { a = 100; a > 20 => { b = 7; b * 6; } 0; }", 42],
    ["isEven(n) = n % 2 == 0; main = { isEven(4) => 1; 0; }", 1],
    ["main = { sum := 0; each i < 11 { sum -> sum + i; } sum; }", 55],
    ["main = { s := 0; each i < 7 { when i % 2 == 0 { s -> s + i; } } s; }", 12],
    ["main = { a = { each i < 10 { i > 4 => i; } 10; } a*2; }", 10],
    ["main = { x = { true => false; true; } x => 2; 1; }", 1],
    ["main = { n = 4; v [i = 0, s = 0] = { i == n => s; x = { i < 2 => 1; 10; } next i+1, s+x; } v; }", 22],
    ["main = { total [n=6, sum=0] = { n == 0 => sum; n % 2 == 0 => next n-1, sum; next n-1, sum+n; } total; }", 9],
    ["prime(n) = { n < 2 => false; each i < n-2 { n % (i+2) == 0 => false; } true; } main = { prime(37) => 42; 0; }", 42],
    ["show(n) = { when n >= 10 { do show(n / 10); } write n % 10 + 48; 0; } main = { do show(42); write \"\\n\"; 0; }", 0, [], "42\n"],
    ["main = { // a comment\n b = false; b => 1; // decline\n 42; }", 42],
    ["main = {\r\n    x = 3;\r\n    x*2;\r\n}", 6],
    ["main = { result [a = 1071, b = 462] = { b == 0 => a; next b, a%b; } result * 2; }", 42],
    ["rule edge(start,frames,ticks) = start+frames*ticks; main = { s := 100; frames := 15; result = { keep edge(s -> 113, frames -> ?, 4) else 1; 0; } result + frames; }", 16],
    ["main = { x = { fit 4 + ?n * 3 == 19 => n * 2; 99; } x + 1; }", 11],
    ["main = { x [i = 0, s = 0] = { i == 100 => s; step = { i % 2 == 1 => 2; 1; } next i+1, s+step; } x + 1; }", 151],
    ["main = { fee := { true => 7; 8; } fee -> fee + 1; fee; }", 8],
    ["main = { each i < 4 { each j < 4 { when i == j { write i + 48; } } } 0; }", 0, [], "0123"],
    ["inc(x) = x+1; double(n) = inc(n)+n-1; main = double(21);", 42],
    ["times(x) = x * 2; inc(x) = x+1; main = times(inc(20));", 42],
    ["main = { n := read; n == 256 => 0; n; }", 0],
    ["main = { n := read; n == 256 => 0; n; }", 255, [255]],
    ["main = { a := 2; a -> a + 7; a == 9 => 1; 0; }", 1],
    ["main [i = 0] = { i > 10 => i; next i + 1; }", 11],
    ["mainx() = 42; main = mainx();", 42],
    ["main = { paid [left = 8, used = 2] = { n = read; n == 256 => used; next keep (left -> ?) + (used -> used + n) else used; } paid + 10; }", 15, [3,6,5]],
    ["main [a=8,b=2] = { n = read; n == 256 => b; next keep (a -> ?) + (b -> b+n) else next a,b; }", 10, [3,6,5]],
    ["main [a=8,b=2] = { n = read; n == 256 => b; n > 0 => next keep (a -> ?) + (b -> b+n) else b; next a,b; }", 5, [3,6,5]],
    ["main = { f [a=8,b=2] = { n = read; n == 256 => b; next keep (a -> ?) + (b -> b+n) else { write 70; b; } } f; }", 5, [3,6,5], "F"],
    ["main = { print 0; print 4294967295; print \"ok\"; 0; }", 0, [], "0\n4294967295\nok\n"],
    ["main = { count := 0; each i < read { count -> count + i; } count + read; }", 13, [4,7]],
    ["main = { each i < 0 { write i; } 42; }", 42],
    ["main = { a := true; b := 0; a -> !a, b -> b+1; a => 0; b; }", 1],
    ["main = { fee = { feeInput = read; feeInput < 50 => 8; 0; } fee + 1; }", 9, [10]],
    ["main = { total [x=1, y=x+1] = { x >= 3 => y; next x+1, x+y; } total; }", 5],
    ["main = { count [i = 0] = { i == 1000000 => i; next i + 1; } count; }", 1000000],
    ["walk(n) = { n == 0 => 42; next n-1; } main = walk(1000000);", 42],
    ["main = { x = { true => { y = { true => 23; 0; } y + 1; } 0; } x + 1; }", 25],
    ["main = { result [v = 1] = { v > 10 => v; when v < 4 { v < 4 => next v*2; } next v + 1; } result; }", 11],
    ["main = { a = { each i < 5 { when i < 3 { i == 2 => 9; } } 12; } a+1; }", 10],
    ["buffer b[4]; main = { b[0] -> 40; v = b; value = v[0]; b[0] -> 2; b[0]+value; }", 42],
    ["main = { flag = true; flag => 42; 1; }", 42],
    ["isZero(x) = x == 0; main = { flag = isZero(0); flag => 42; 0; }", 42],
    ["main = { x := { fit ?n + 5 == 12 => n; 1; } x -> x*6; x; }", 42],
  ]
  for (const args of cases) api.check(...args)
  assert.throws(() => api.compile(invalidAnswers[0][0]), /expected ;/)
  console.log("ok ", cases.length, "scopes, expressions, branches, next, checked updates and I/O")
}

export const invalidAnswers = [
  ["main = { x = 3 y = 4; x + y; }", "expected ; between statements"],
  ["main = { print 3\n 0; }", "expected ; between statements"],
  ["main = { write \"a\" write \"b\"; 0; }", "expected ; between statements"],
  ["main = { 1; 2; }", "statement after final answer"],
  ["main = { 42;", "expected }"],
  ["main = { x = 42; }", "missing final answer"],
  ["main = {}", "missing final answer"],
  ["main = { x = { 1; };", "expected }"],
  ["main = { when true { print 1;", "expected }"],
  ["main = { each i < 2 print i; 0; }", "expected {"],
  ["main = { each i < 2 { 1; } 0; }", "action block"],
  ["main = { when true { a = 1; } a; }", "unknown name"],
  ["main = { a = { y = 1; y; }; y; }", "unknown name"],
  ["main = { x = 1;; x; }", "empty statement"],
  ["main = { ; 0; }", "empty statement"],
  ["main = { flag = true; flag => { 3; } }", "missing final answer"],
  ["main = { fit ?n == 1 => { n; } n; }", "unknown name"],
  ["main = { a := 1; a -> a+1 a; }", "expected ; between statements"],
  ["one() = 1 main = one();", "expected ; between statements"],
  ["main = { x = { 1; };\n    x -> 5; x; }", "read-only binding"],
  ["buffer b[1]; main = { v=b; b[0] -> 1; v[0]; }", "conflicts"],
  ["main = { x = 4; x = 3; x; }", "use ->"],
  ["main = { x = 4; x -> 3; x; }", "read-only binding"],
  ["main = { x := 3; x -> false; 0; }", "type mismatch"],
  ["main = { a := 1; a -> 2, a -> 3; a; }", "duplicate update target"],
  ["main = { n = { n + 1; } n; }", "own definition"],
  ["main = { n = 42; }", "missing final answer"],
  ["main = { true => 1; }", "missing final answer"],
  ["main = { 1 => 2; 3; }", "type mismatch"],
  ["main = { 42; write 42; }", "statement after final answer"],
  ["main = { false => 1; 2 => 3; 0; }", "type mismatch"],
  ["main = { n = { false => false; 3; } n; }", "inconsistent answer"],
  ["main = false;", "inconsistent answer"],
  ["test(x) = { x == 0 => false; 1; } main = 0;", "inconsistent answer"],
  ["main = { next 1; }", "next needs"],
  ["step(x,y) = { y == 0 => x; next y; } main = 0;", "number of next"],
  ["main [n = 1] = { next n + 1; }", "missing final answer"],
  ["main [n = 1] = { n > 2 => n; next n, 2; }", "number of next"],
  ["main [n = 1] = { n > 2 => n; next false; }", "type mismatch"],
  ["main [n = 1] = { n -> n + 1; n; }", "read-only binding"],
  ["main = { total [a=0] = { a == 2 => a; next a + 1; } a; }", "unknown name"],
  ["main = { each i < 2 { write i; } i; }", "unknown name"],
  ["main = { each i < 2 { i -> i+1; } 0; }", "read-only binding"],
  ["main = { when 1 { write 2; } 0; }", "type mismatch"],
  ["main = { when true { x = 1; } x; }", "unknown name"],
  ["main = { when true { 0; } 1; }", "action block"],
  ["main = { when true; 0; }", "expected {"],
  ["main = { x = 3 y = 5; 0; }", "expected ;"],
  ["main = { fit ?n == 4; 0; }", "expected =>"],
  ["main = { fit ?n == 4 => n; n; }", "unknown name"],
  ["buffer bytes[2]; main = { v = bytes; v[0] -> 1; 0; }", "read-only binding"],
  ["buffer bytes[2]; main = { v = bytes; bytes[0] -> 1; v[0]; }", "conflicts"],
  ["buffer b[2]; main = { v = b; a [i=0] = { i == 1 => i; write v[0]; b[0] -> 3; next i+1; } a; }", "conflicts"],
  ["buffer b[2]; main = { v = b; each i < 2 { write v[i]; b[i] -> 2; } 0; }", "conflicts"],
  ["main [x=1] = { y := 0; next keep (x -> ?) + (y -> 1) else 0; }", "current loop inputs"],
  ["f(a) [x=1] = { next keep (x -> ?) + (a -> 1) else 0; } main = f(1);", "current loop inputs"],
  ["f(a,b) = { next keep (a -> ?) + (b -> 1) + a else 0; } main = f(1,2);", "use each target once"],
  ["f(a,b) = { next keep (a -> ?) + (a -> 1) else 0; } main = f(1,2);", "duplicate update target"],
  ["f(a,b) = { keep (a -> ?) + (b -> 1) else 0; 1; } main = f(1,2);", "read-only binding"],
  ["main = { x = 1; next keep (x -> ?) + (x -> 2) else 0; }", "next needs"],
  ["main = { y = { true => 1; } y; }", "missing final answer"],
  ["main [a=0,b=1] = { next keep (a -> ?) + (b -> 1); }", "keep requires else"],
  ["main = { x = 2; each i < true { print x; } 0; }", "type mismatch"],
  ["main = { print true; 0; }", "type mismatch"],
  ["main =", "missing final answer"],
  ["main = 42", "expected ;"],
  ["rule twice(n)=n*2 main=1;", "expected ;"],
  ["buffer b[3] main=0;", "expected ;"],
]
