"""Test ui-cursor.jal on an inactive desktop, independently of physical input."""
import ctypes as C
from ctypes import wintypes as W
import sys
import time
from ui_win32 import inspect_window
from ui_win32_desktop import app_cursor, private_desktop

user = C.WinDLL("user32", use_last_error=True)
user.SetProcessDpiAwarenessContext(C.c_void_p(-4))
user.LoadCursorW.restype = W.HANDLE


def check_pointer(handle, send, text, current):
    dpi = user.GetDpiForWindow(W.HWND(handle(0)))

    def px(dip):
        return (dip * dpi + 48) // 96

    # A queued WM_MOUSELEAVE may have no cursor sample on an inactive
    # desktop. Keep (0, 0) inside the private window for that case.
    assert user.SetWindowPos(W.HWND(handle(0)), None, -px(360), -px(190), 0, 0, 0x15)
    # Each single move is followed immediately by GetCursor. Another
    # WM_SETCURSOR request would conceal a one-message lag in the host.
    def move(x, shape):
        send(0, 0x200, 0, px(x) | (px(76) << 16))
        found = current()
        assert found == user.LoadCursorW(0, shape), (x, shape, found)

    move(227, 32644)  # horizontal resize
    move(63, 32513)   # text
    move(244, 32512)  # default
    move(51, 32513)
    # A button may set the arrow without notifying the scene of a move.
    # Returning to the same logical text area must reinstall its I-beam.
    send(4, 0x20, handle(4), 1 | (0x200 << 16))  # WM_SETCURSOR, HTCLIENT
    assert current() == user.LoadCursorW(0, 32512)
    move(60, 32513)
    send(4, 0x200, 0, px(8) | (px(8) << 16))
    label = text(4)
    assert label == "Hover", label
    move(226, 32644)
    label = text(4)
    assert label == "Idle", label
    assert not handle(5), "passive samples produced a click or drag"


def verify(handle, send, text):
    with app_cursor(handle(0)) as current:
        check_pointer(handle, send, text, current)
    # Only our test editor receives text. An incomplete pair must not
    # publish a change or corrupt the preceding Chinese character.
    send(2, 0x10d)
    send(2, 0x286, ord("字"))
    send(2, 0x10e)
    assert text(7) == "字"
    send(2, 0x102, 0xd83d)
    assert text(7) == "字"
    send(2, 0x102, 0xde80)
    assert text(7) == "🚀"
    assert user.PostMessageW(W.HWND(handle(2)), 0x100, 8, 1)
    for _ in range(60):
        if not handle(7):
            break
        time.sleep(.01)
    assert not handle(7), "missing Backspace"
    print("ok  committed text, surrogate pair and Backspace")
    print("ok  immediate I-beam, resize, arrow, child return and hover without a button or focus change")


if __name__ == "__main__":
    with private_desktop(sys.argv[1]) as process:
        inspect_window(sys.argv[1], 4, verify, process=process)
