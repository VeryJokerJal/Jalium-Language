"""Verify examples/ui/text-box against its own Win32 input providers."""
import ctypes as C
from ctypes import wintypes as W
import sys
import time
from ui_win32 import inspect_window
from ui_win32_desktop import private_desktop

user = C.WinDLL("user32", use_last_error=True)
user.SetProcessDpiAwarenessContext(C.c_void_p(-4))


class ThreadInfo(C.Structure):
    _fields_ = [("size", W.DWORD), ("flags", W.DWORD), ("active", W.HWND),
                ("focus", W.HWND), ("capture", W.HWND), ("menu", W.HWND),
                ("move", W.HWND), ("caret", W.HWND), ("rect", W.RECT)]


def verify(handle, send, text):
    edit = handle(10)
    thread = user.GetWindowThreadProcessId(W.HWND(edit), None)
    dpi = user.GetDpiForWindow(W.HWND(edit))

    def wait_focus(target=10):
        info = ThreadInfo()
        info.size = C.sizeof(info)
        for _ in range(100):
            assert user.GetGUIThreadInfo(thread, C.byref(info))
            if info.focus == handle(target):
                return
            time.sleep(.01)
        actual = user.GetDlgCtrlID(W.HWND(info.focus)) if info.focus else None
        raise AssertionError(("unexpected focus", target, actual, "active", info.active, "app", handle(0)))

    def margins(left, right):
        scale = lambda dip: (dip * dpi + 48) // 96
        actual = send(10, 0xd4)  # EM_GETMARGINS
        assert (actual & 65535, actual >> 16) == (scale(left), scale(right)), hex(actual)

    def post(control, key):
        dest = W.HWND(handle(control))
        assert user.PostMessageW(dest, 0x100, key, 1)
        assert user.PostMessageW(dest, 0x101, key, 0xc0000001)

    wait_focus()
    assert text(10) == "" and text(13) == ""  # no placeholder in the value
    assert not user.IsWindowEnabled(W.HWND(handle(13)))
    assert user.IsWindowEnabled(W.HWND(handle(12)))
    assert user.GetWindowLongW(W.HWND(handle(12)), -16) & 0x800  # ES_READONLY
    send(12, 0x102, ord("x"))
    assert text(12) == "src/main.jal"
    margins(36, 48)
    # A frame during composition must not overwrite the pending text.
    sample = "中文 abc 扩展"
    src = C.create_unicode_buffer(sample)
    send(10, 0x10d)
    send(10, 12, 0, C.addressof(src))
    send(10, 0x200, 0, 8 | (10 << 16))
    assert text(10) == sample
    send(10, 0x10e)
    send(10, 0xb1, 3, 6)
    for left, right in [(6, 45), (40, 51), (36, 48)] * 3:
        send(20, 0xf5)
        wait_focus()
        assert handle(10) == edit and text(10) == sample
        assert send(10, 0xb0) == (3 | (6 << 16))
        margins(left, right)
    # Enter takes the key route without transferring focus to the button.
    for left, right in [(6, 45), (40, 51), (36, 48)]:
        old = text(5)
        post(10, 13)
        for _ in range(100):
            if text(5) != old:
                break
            time.sleep(.01)
        assert text(5) != old
        wait_focus()
        margins(left, right)
        assert handle(10) == edit and text(10) == sample
        assert send(10, 0xb0) == (3 | (6 << 16))
    send(10, 0x102, ord("框"))
    assert text(10) == "中文 框 扩展"
    send(20, 0xf5)
    wait_focus()
    assert send(10, 0xc6)  # EM_CANUNDO
    send(10, 0xc7)
    assert text(10) == sample
    # A single-line viewport can have a non-zero first character even on
    # hosts reporting zero for EM_GETFIRSTVISIBLELINE. Check the native
    # hit position used by the text renderer with each slot arrangement.
    long = "中文abc1" * 28 + "——最后"
    src = C.create_unicode_buffer(long)
    send(10, 12, 0, C.addressof(src))
    send(10, 0xb1, len(long), len(long))
    send(10, 0x102, ord("端"))
    for _ in range(3):
        send(20, 0xf5)
        wait_focus()
        left = send(10, 0xd4) & 65535
        assert send(10, 0xd7, 0, left | (8 << 16)) & 65535
        assert text(10).endswith("最后端")

    post(10, 36)  # Home
    for _ in range(100):
        if send(10, 0xb0) == 0:
            break
        time.sleep(.01)
    assert send(10, 0xb0) == 0 and not (send(10, 0xd7, 0, left | (8 << 16)) & 65535)
    for control, target in [(10, 12), (12, 20), (20, 10)]:
        post(control, 9)  # Tab includes read-only, skips disabled
        wait_focus(target)
    print("ok  input templates, native margins, focus, selection, composition, undo, long text, Enter, Home and Tab")


def verify_clip(handle, send, text):
    target = W.HWND(handle(10))
    dpi = user.GetDpiForWindow(target)

    def hit(x, y):
        point = W.POINT((x * dpi + 48) // 96, (y * dpi + 48) // 96)
        assert user.ClientToScreen(target, C.byref(point))
        pos = (point.x & 65535) | ((point.y & 65535) << 16)
        return C.c_ssize_t(send(10, 0x84, 0, pos)).value  # WM_NCHITTEST

    value = C.create_unicode_buffer("ABC 视口测试 123")
    send(10, 12, 0, C.addressof(value))
    send(10, 0xb1, 4, 8)
    for clipped in (True, False, True):
        assert handle(10) == target.value and text(10) == value.value
        assert send(10, 0xb0) == (4 | (8 << 16))
        assert hit(100, 26) == 1  # HTCLIENT
        for x, y in [(72, 26), (263, 26), (100, 6), (100, 50)]:
            assert hit(x, y) == (-1 if clipped else 1)  # HTTRANSPARENT
        send(20, 0xf5)
        time.sleep(.08)
    print("ok  stable viewport, selection and hit testing at all four ancestor edges")


if __name__ == "__main__":
    # GetNextDlgTabItem uses the input queue's focus and Shift state. Keep
    # these key events separate from a user typing in another application.
    with private_desktop(sys.argv[1]) as process:
        inspect_window(sys.argv[1], 20, verify, process=process)
    if len(sys.argv) > 2:
        with private_desktop(sys.argv[2]) as process:
            inspect_window(sys.argv[2], 20, verify_clip, process=process)
