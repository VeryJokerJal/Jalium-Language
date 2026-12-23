"""Linux ARM64 native scale benchmark. Run after ./bootstrap/self from repo root."""
import hashlib
import json
import os
from pathlib import Path
import random
import subprocess
import tempfile
import argparse
import sys

ROOT = Path.cwd()
COMMANDS = {
    'Jalium': './jal build input.jal --release -o app',
    'C': 'gcc -O2 input.c -o app',
    'C++': 'g++ -O2 input.cpp -o app',
    'Go': 'go build -o app input.go',
    'Rust': 'rustc -O input.rs -o app',
    'C#': ('dotnet publish input.cs -c Release -r linux-arm64 -p:PublishAot=true '
           '-p:CppCompilerAndLinker=gcc -p:NuGetAudit=false --disable-build-servers -o out'),
}

# Keep the original six-language run and consumers of COMMANDS unchanged.
# The optional control needs a prebuilt compiler, runtime and standard library.
def command(lang):
    if lang == 'Kaula':
        return 'build/bin/kaulac -cc gcc -no-cache -release -output-dir . input.kl'
    return COMMANDS[lang]


def generate(lang, n):
    if lang == 'Jalium':
        lines = ['seed = 256;']
        start = 'f{}(a) = {{ x := a;'
        end = 'x; }'
        main = 'main [v = read] = { v == seed => 0; y := v;'
        call = 'when true {{ z = f{}(y); y -> z; }}'
        finish = 'print y; next read; }'
    elif lang == 'Kaula':
        lines = ['import std.io extern fn read(fd: i32, buf: *u8, n: u64) -> i64']
        start = 'fn stage{}(a: u32) u32 {{ u32 x = a'
        end = 'return x }'
        main = ('fn main() { u8 b[1] = [0]; while (read(0, &b[0], 1) == 1) { '
                'u32 y = as<u32>(b[0]);')
        call = 'y=stage{}(y);'
        finish = 'std.io.println(y) } }'
    elif lang == 'Rust':
        lines = ['use std::io::{self, Read};']
        start = 'fn f{}(mut x: u32) -> u32 {{'
        end = 'x }'
        main = 'fn main(){ for b in io::stdin().lock().bytes() { let mut y = b.unwrap() as u32;'
        call = 'y=f{}(y);'
        finish = 'println!("{}", y); } }'
    elif lang == 'C#':
        lines = ['using System; class Program {']
        start = 'static uint f{}(uint x){{'
        end = 'return x;}'
        main = ('static void Main(){ var stdin=Console.OpenStandardInput(); int v; '
                'while((v=stdin.ReadByte())!=-1){ uint y=(uint)v;')
        call = 'y=f{}(y);'
        finish = 'Console.WriteLine(y); } } }'
    elif lang == 'Go':
        lines = ['package main; import ("os"; "fmt")']
        start = 'func f{}(x uint32) uint32 {{'
        end = 'return x }'
        main = 'func main(){ var b [1]byte; for { if n,_ := os.Stdin.Read(b[:]); n==0 {return}; y := uint32(b[0])'
        call = 'y=f{}(y)'
        finish = 'fmt.Println(y) } }'
    else:
        lines = ['#include <stdio.h>']
        start = 'static unsigned f{}(unsigned x){{'
        end = 'return x;}'
        main = 'int main(void){ int v; while((v=getchar())!=EOF){ unsigned y=v;'
        call = 'y=f{}(y);'
        finish = 'printf("%u\\n",y);}return 0;}'
    groups = n // 250
    q, r = divmod(n - 3*groups - 3, groups)
    k = 0
    for i in range(groups):
        lines.append(start.format(i))
        for _ in range(q + (i < r)):
            k += 1
            op = '^' if k % 32 == 0 else '+'
            val = k*7919 % 997 + 1
            lines.append(f'x -> x {op} {val};' if lang == 'Jalium' else f'x {op}= {val};')
        lines.append(end)
    lines.append(main)
    lines.extend(call.format(i) for i in range(groups))
    lines.append(finish)
    assert len(lines) == n
    return ('\n'.join(lines)+'\n').encode()


def oracle(n, inputs):
    # Combine only consecutive additions. Values stay below 2^31.
    vals = list(inputs)
    acc = 0
    for k in range(1, n-3*(n//250)-2):
        v = k*7919 % 997 + 1
        if k % 32:
            acc += v
        else:
            vals = [(x+acc)^v for x in vals]
            acc = 0
    return ''.join(f'{x+acc}\n' for x in vals).encode()


def measure(args, data=b'', cwd=None):
    with tempfile.TemporaryFile() as record:
        fd = record.fileno()
        output = subprocess.check_output([METER, str(fd), *args], input=data, pass_fds=(fd,), cwd=cwd)
        record.seek(0)
        ms, rss = record.read().split()
        return [float(ms), int(rss)], output


def digest(data):
    return hashlib.sha256(data).hexdigest()


def run(n, lang, directory, repeats, kaula_root=None):
    cmd = command(lang).split()
    if lang == 'Jalium':
        cmd[0] = str(ROOT/'jal')
    source = generate(lang,n)
    name = next(arg for arg in cmd if arg.startswith('input.'))

    exe = Path({'C#':'out/input', 'Kaula':'input'}.get(lang, 'app'))
    builds = []
    for attempt in range(repeats):
        folder = Path(directory)/str(attempt)
        folder.mkdir()
        os.chdir(folder)
        Path(name).write_bytes(source)
        try:
            if lang == 'Kaula':
                # Use the prepared Kaula runtime in its own checkout. User
                # sources and destinations are fresh on every invocation.
                args = [*cmd[:-2], str(folder), str(folder/name)]
                builds.append(measure(args, cwd=kaula_root)[0])
            else:
                builds.append(measure(cmd)[0])
        except subprocess.CalledProcessError as exc:
            print(exc.output.decode(errors='replace'), file=sys.stderr)
            raise
    # Use a reproducible permutation of all byte values after compilation.
    data = bytes(random.Random(7919).sample(range(256),256))
    expected = oracle(n,data)
    runs = []
    for i in range(8):
        result, actual = measure([str(exe.resolve())],data)
        if actual != expected:
            raise ValueError((lang,actual[:60],expected[:60]))
        if i:
            runs.append(result)
    return dict(language=lang,lines=n,command=command(lang),source_bytes=len(source),
                source_sha256=digest(source),binary_bytes=exe.stat().st_size,
                binary_sha256=digest(exe.read_bytes()),input_hex=data.hex(),
                output_sha256=digest(expected),build_ms_rss_bytes=builds,
                run_ms_rss_bytes=runs)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--languages', nargs='+', choices=[*COMMANDS, 'Kaula'], default=list(COMMANDS))
    parser.add_argument('--lines', nargs='+', type=int, choices=[100000,1000000], default=[100000,1000000])
    parser.add_argument('--kaula-root', type=Path, help='Kaula checkout with build/bin/kaulac')
    args = parser.parse_args()
    if 'Kaula' in args.languages:
        if not args.kaula_root or not (args.kaula_root/'build/bin/kaulac').is_file():
            parser.error('Kaula needs --kaula-root with the compiler, std and runtime built')
        args.kaula_root = args.kaula_root.resolve()
    for n in args.lines:
        for lang in args.languages:
            with tempfile.TemporaryDirectory() as tmp:
                try:
                    print(json.dumps(run(n,lang,tmp,3,args.kaula_root)),flush=True)
                finally:
                    os.chdir(ROOT)


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as meter_dir:
        METER = Path(meter_dir)/'meter'
        subprocess.run(['gcc','-O2','benchmarks/native_scale_meter.c','-o',METER],check=True)
        main()
