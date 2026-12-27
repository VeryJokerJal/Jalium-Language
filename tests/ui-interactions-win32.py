"""Exercise the child providers of the packaged interactions example on Windows."""
import ctypes as C
import sys
import time
from ui_win32 import inspect_window


def verify(handle, send, text):
    assert text(11) == "7.50"
    send(13, 0x200, 0, (12 << 16) | 10)
    send(13, 0x201, 1, (12 << 16) | 10)
    time.sleep(.12)
    send(13, 0x202, 0, (12 << 16) | 10)
    assert text(11) == "7.75", text(11)
    for state in [1, 2, 0]:
        send(24, 0xf5)
        assert send(24, 0xf0) == state, state
    send(3, 0xf5)
    send(107, 0xf5)
    time.sleep(.12)
    assert text(107) == "4", text(107)
    updated = C.create_unicode_buffer("8")
    send(107, 0x0c, 0, C.addressof(updated))
    send(0, 0x100, 13)
    time.sleep(.10)
    assert text(98) == "40", text(98)
    send(91, 0xf5)
    assert text(98) == "36"
    for _ in range(3):
        send(3, 0xf5)
        assert text(98) == "36"
        send(4, 0xf5)
        send(76, 0xf5)
        time.sleep(.48)
        assert handle(73) and text(73) == "归档"
        send(0, 0x100, 27)
        send(2, 0xf5)
        assert text(11) == "7.75"
    print("ok  Windows number, tri-state, grid editing and undo, reveal, Esc and repeated page changes")


if __name__ == "__main__":
    inspect_window(sys.argv[1], 11, verify)
