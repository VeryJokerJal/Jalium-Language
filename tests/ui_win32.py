"""Test only a window owned by the executable started for this check."""
import ctypes as C
from ctypes import wintypes as W
from pathlib import Path
import subprocess
import time


def inspect_window(exe, ready, check, *, process=None, **launch_options):
    user = C.WinDLL("user32", use_last_error=True)
    user.IsWindowVisible.argtypes = [W.HWND]
    user.GetDlgItem.restype = W.HWND
    user.GetDlgItem.argtypes = [W.HWND, C.c_int]
    user.SendMessageTimeoutW.argtypes = [W.HWND, W.UINT, W.WPARAM, W.LPARAM,
                                          W.UINT, W.UINT, C.POINTER(C.c_size_t)]
    user.GetWindowThreadProcessId.argtypes = [W.HWND, C.POINTER(W.DWORD)]
    user.GetClassNameW.argtypes = [W.HWND, W.LPWSTR, C.c_int]
    callback = C.WINFUNCTYPE(W.BOOL, W.HWND, W.LPARAM)
    app = None
    if process is None:
        process = subprocess.Popen([str(Path(exe).resolve())], **launch_options)

    @callback
    def locate(hwnd, _):
        nonlocal app
        owner = W.DWORD()
        user.GetWindowThreadProcessId(hwnd, C.byref(owner))
        name = C.create_unicode_buffer(64)
        if owner.value == process.pid:
            user.GetClassNameW(hwnd, name, len(name))
            if name.value == "JaliumUI":
                app = hwnd
                return False
        return True

    def handle(control):
        return user.GetDlgItem(app, control) if control else app

    def send(control, msg, wp=0, lp=0):
        result = C.c_size_t()
        target = handle(control)
        assert target and user.SendMessageTimeoutW(target, msg, wp, lp, 2, 3000, C.byref(result)), (control, msg)
        return result.value

    def text(control):
        buf = C.create_unicode_buffer(256)
        send(control, 13, len(buf), C.addressof(buf))
        return buf.value

    try:
        for _ in range(150):
            user.EnumWindows(locate, 0)
            if app and user.IsWindowVisible(app) and handle(ready):
                break
            assert process.poll() is None, process.returncode
            time.sleep(.08)
        assert app and user.IsWindowVisible(app) and handle(ready), "D3D12 window did not expose the requested control"
        check(handle, send, text)
    finally:
        if app and process.poll() is None:
            user.PostMessageW(W.HWND(app), 0x10, 0, 0)
        try:
            process.wait(timeout=3)
        except subprocess.TimeoutExpired:
            process.terminate()
            process.wait()
