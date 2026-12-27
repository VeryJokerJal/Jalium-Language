"""Measure the real D3D12 frame submissions of the packaged intervals window."""
import ctypes as C
from ctypes import wintypes as W
import os
from pathlib import Path
import re
from statistics import median
import subprocess
import sys
from tempfile import TemporaryDirectory
import time

from ui_win32 import inspect_window


def run(exe, trace):
    user = C.WinDLL("user32", use_last_error=True)
    user.ShowWindow.argtypes = [W.HWND, C.c_int]
    user.IsIconic.argtypes = [W.HWND]
    user.IsWindowVisible.argtypes = [W.HWND]

    def rows():
        return [(int(a), int(b), int(c)) for a, b, c in re.findall(
            rb"Jalium animation version=(\d+).*? present_us=(\d+).*? total_us=(\d+)", trace.read_bytes())]

    def quiet():
        time.sleep(.18)
        count = len(rows())
        time.sleep(.35)
        assert len(rows()) == count, "unexpected redraw while minimized or settled"

    def check(handle, send, text):
        window = handle(0)
        send(50, 0xf5)
        assert text(11) == "计时中"
        time.sleep(.45)
        n = len(rows())
        time.sleep(3.2)
        records = rows()[n:]
        assert len(records) > 10 and text(10) not in ("00:30", "00:29")
        version, finish, duration = zip(*records)
        assert all(a < b for a, b in zip(version, version[1:]))
        delta = sorted((b - a) / 1000 for a, b in zip(finish, finish[1:]))
        assert min(delta) > 0 and max(duration) < 3_000_000
        rate = 1e6 * (len(finish) - 1) / (finish[-1] - finish[0])
        display = re.search(rb"Jalium display hz=(\d+) dpi=(\d+)", trace.read_bytes())
        assert display, "no refresh-rate trace"
        hz, dpi = map(int, display.groups())
        print(f"ok  {len(finish)} animation presents, {rate:.1f}/s on {hz} Hz at {dpi} dpi, "
              f"interval p50 {median(delta):.2f} ms, p95 {delta[len(delta)*95//100]:.2f} ms, "
              f"end-to-end p95 {sorted(duration)[len(duration)*95//100]/1000:.2f} ms")
        user.ShowWindow(window, 6)  # SW_MINIMIZE
        assert user.IsIconic(window)
        quiet()
        before = text(10)
        time.sleep(1.1)
        assert text(10) == before
        user.ShowWindow(window, 9)  # SW_RESTORE
        assert not user.IsIconic(window) and user.IsWindowVisible(window)
        time.sleep(.12)
        resumed = text(10)
        # Restore may cross a second boundary, but never includes hidden time.
        assert 0 <= int(before[-2:]) - int(resumed[-2:]) <= 1
        time.sleep(1.25)
        assert text(10) != resumed
        send(51, 0xf5)
        assert text(11) == "已暂停"
        time.sleep(1.3)
        quiet()
        print("ok  Win32 clock stops while minimized, resumes without catch-up and sleeps after settling")

    with trace.open("wb") as log:
        inspect_window(exe, 10, check, env={**os.environ, "JALIUM_UI_TRACE": "1"},
                       stdout=log, stderr=log, stdin=subprocess.DEVNULL)


if __name__ == "__main__":
    with TemporaryDirectory() as folder:
        run(sys.argv[1], Path(folder) / "trace.log")
