# Save only a complete final product. The producer is a shell function
# taking the remaining arguments and streaming one product to stdout.
write_product() {
    local dest=$1 kind=$2
    shift 2
    if [[ -L "$dest" || ( -e "$dest" && ! -f "$dest" ) ]]; then
        echo "Refusing non-regular output $dest" >&2
        return 73
    fi
    if [[ -f "$dest" ]] && "$@" | cmp -s - "$dest"; then
        if [[ "$kind" == executable && ! -x "$dest" ]]; then chmod +x "$dest"; fi
        return 0
    fi
    if [[ -f "$dest" && "$replace" != --replace ]]; then
        echo "Different $dest exists. Use --replace to rebuild." >&2
        return 73
    fi
    # Verify the producer before retiring a different product. Never
    # truncate an executable in place. A running image can still hold
    # that inode, including its old macOS code-signing state.
    "$@" > /dev/null || return $?
    if [[ -f "$dest" ]]; then
        [[ ! -L "$dest" ]] || return 73
        unlink "$dest" || return $?
    fi
    (set -C; "$@" > "$dest") || return $?
    "$@" | cmp - "$dest" || return $?
    if [[ "$kind" == executable ]]; then chmod +x "$dest"; fi
}
