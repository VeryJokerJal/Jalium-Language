#!/bin/bash
# Execute in the read-only Linux image. No port mapping or external network.
set -euo pipefail
coproc SERVER { exec "$1" < <(printf '\x01\x7f\x00\x00\x01\x00\x00'); }
pid=$SERVER_PID
trap 'kill "$pid" 2>/dev/null || :' EXIT
read -rt 8 -u "${SERVER[0]}" port
[[ $port =~ ^[0-9]+$ ]]
exec 3<>"/dev/tcp/127.0.0.1/$port"
printf '+A\x01' >&3
check() {
    [[ $(od -An -tx1 -N4 | tr -d ' \n') == "$1" ]]
}
check 00c94101 <&3
exec 3>&-
exec 4<>"/dev/tcp/127.0.0.1/$port"
printf '+A\x01?-A-A?' >&4
check 00c94101 <&4
check 00c80001 <&4
check 00cc4100 <&4
check 00cc4100 <&4
check 00c80100 <&4
exec 4>&-
kill "$pid"
wait "$pid" || [[ $? == 143 ]]
trap - EXIT
if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then exit 1; fi
