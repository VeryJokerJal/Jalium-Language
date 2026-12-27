"""Exercise real Windows button providers and the timer input clock."""
import sys
import time
from ui_win32 import inspect_window


def check(handle, send, text):
    assert text(10) == "00:30"
    assert send(21, 0xf0) == 1
    send(20, 0xf5)
    assert send(21, 0xf0) == 0 and send(20, 0xf0) == 1
    assert text(10) == "00:15"
    for state in (1, 2, 0):
        send(23, 0xf5)
        assert send(23, 0xf0) == state
    send(41, 0xf5)
    assert handle(63) and text(63) == "60 秒"
    send(63, 0xf5)
    assert text(10) == "01:00"
    send(31, 0xf5)
    assert text(10) == "01:05"
    send(50, 0xf5)
    assert text(11) == "计时中"
    for _ in range(100):
        if text(10) != "01:05":
            break
        time.sleep(.03)
    assert text(10) != "01:05"
    send(51, 0xf5)
    assert text(11) == "已暂停"
    before = text(10)
    send(2, 0xf5)
    assert text(10) == before
    send(40, 0xf5)
    assert text(10) == "01:00"
    print("ok  Windows radio group, tri-state, split menu, increment, busy, pause, theme change and reset")


if __name__ == "__main__":
    inspect_window(sys.argv[1], 10, check)
