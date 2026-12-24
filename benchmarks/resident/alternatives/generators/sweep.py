import subprocess, os, sys, re, struct
from pathlib import Path
t=Path(__file__).parent
plan='Rm'+Path('benchmarks/resident/plan.jal').read_text()


def build(app,src):
    for out,compiler,content in [(t/'tool',t/'previous','Rm'+src),(t/app,t/'tool',plan)]:
        r=subprocess.run([compiler],input=content.encode(),capture_output=True)
        if r.returncode:raise ValueError((r.returncode,r.stdout[:150]))
        out.write_bytes(r.stdout);out.chmod(0o700)


def asm(s):
    f=t/'code.s';f.write_text('.text\n'+s+'\n')
    o=t/'code.o'
    subprocess.run(['clang','-mcpu=native','-c',f,'-o',o],check=True)
    lines=subprocess.check_output(['xcrun','llvm-objdump','-d',o]).decode()
    return re.findall(r'\w+: ([\da-f]{8})\s',lines)


def words(seq):return ''.join('do word32(0x'+op+');\n' for op in seq)
