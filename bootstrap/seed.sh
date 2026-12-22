#!/bin/sh
# Transcribe the chosen byte listing directly into the final executable.
# No object files, assembler, linker, or external signing step.
set -eu
case "$#:${1:-}" in
    0:|1:--replace) ;;
    *) echo 'Usage: bootstrap/seed.sh [--replace]' >&2; exit 64 ;;
esac
cd "$(dirname "$0")/.."
case "$(uname -s)/$(uname -m)" in
    Darwin/arm64) host=macos-arm64 ;;
    Darwin/x86_64) host=macos-x64 ;;
    Linux/aarch64|Linux/arm64) host=linux-arm64 ;;
    Linux/x86_64) host=linux-x64 ;;
    *) echo 'Need macOS or Linux on arm64 or x86-64. Use seed.ps1 on Windows.' >&2; exit 69 ;;
esac
mkdir -p bin
hash() {
    if command -v sha256sum >/dev/null; then sha256sum | cut -d ' ' -f 1
    else shasum -a 256 | cut -d ' ' -f 1; fi
}
while read -r digest target; do
    if [ "$target" = "$host" ]; then expected=$digest; fi
done < bootstrap/SHA256SUMS
transcribe() {
    if command -v xxd >/dev/null; then
        xxd -r "bootstrap/$host.hex"
    else
        # A byte copy fallback on machines without xxd.
        perl -ne 'next unless /^([0-9a-f]+): (.+?)(?: +#.*)?$/;
            $off=hex($1); $s=$2; $s=~s/ //g;
            print "\0" x ($off-$pos), pack("H*",$s); $pos=$off+length($s)/2' "bootstrap/$host.hex"
    fi
}
# Only migrate the previous verified seed for this exact OS and ISA.
# Recompute the new digest before opening the destination for writing.
if [ -L bin/j0 ] || { [ -e bin/j0 ] && [ ! -f bin/j0 ]; }; then
    echo 'Refusing non-regular bin/j0' >&2; exit 73
fi
if [ ! -e bin/j0 ]; then
    (set -C; transcribe > bin/j0)
elif [ "${1:-}" = --replace ] && [ "$(hash < bin/j0)" != "${expected:?missing digest}" ]; then
    while read -r digest target; do
        if [ "$target" = "$host" ]; then previous=$digest; fi
    done < bootstrap/previous-seeds
    [ "$(hash < bin/j0)" = "${previous:?missing previous digest}" ] || {
        echo 'Unrecognized bin/j0. Refusing replacement.' >&2; exit 65;
    }
    [ "$(transcribe | hash)" = "$expected" ] || { echo 'Byte listing mismatch' >&2; exit 65; }
    if [ -n "$(find bin/j0 -links +1 -print)" ]; then
        echo 'Refusing multiply-linked bin/j0' >&2; exit 73
    fi
    # The verified migration gets a fresh executable inode.
    unlink bin/j0
    (set -C; transcribe > bin/j0)
fi
[ "$(hash < bin/j0)" = "${expected:?missing digest}" ] || {
    echo 'Different bin/j0. Use --replace to migrate a verified previous version.' >&2; exit 65;
}
if [ ! -x bin/j0 ]; then chmod +x bin/j0; fi
{ cat bootstrap/assembler.j0; printf '\000'; cat compiler/assembler.jas; } |
    bin/j0 | cmp - bootstrap/assembler.j0
printf '%s\n' "J0 $host: seed hash and assembler fixed point OK"
