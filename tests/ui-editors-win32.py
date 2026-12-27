"""Check semantic EDIT controls and actions in the two interactive examples."""
import ctypes as C
from ctypes import wintypes as W
import sys
import time
from ui_win32 import inspect_window


def wait_for(test, detail):
    for _ in range(150):
        if test():
            return
        time.sleep(.025)
    raise AssertionError(detail)


def edit_menu(field):
    # Query only the UI thread belonging to this example. Keep real mouse,
    # keyboard and clipboard input out of the native test.
    user = C.WinDLL("user32", use_last_error=True)
    user.GetWindowThreadProcessId.argtypes = [W.HWND, C.POINTER(W.DWORD)]
    user.PostMessageW.argtypes = [W.HWND, W.UINT, W.WPARAM, W.LPARAM]
    user.GetClassNameW.argtypes = [W.HWND, W.LPWSTR, C.c_int]
    user.IsWindowVisible.argtypes = [W.HWND]
    thread = user.GetWindowThreadProcessId(field, None)
    callback = C.WINFUNCTYPE(W.BOOL, W.HWND, W.LPARAM)
    menu = []

    @callback
    def locate(window, unused):
        name = C.create_unicode_buffer(64)
        user.GetClassNameW(window, name, len(name))
        if name.value == "#32768" and user.IsWindowVisible(window):
            menu.append(window)
        return True

    def visible():
        menu.clear()
        user.EnumThreadWindows(thread, locate, 0)
        return bool(menu)

    assert thread and not visible()
    assert user.PostMessageW(field, 0x7b, field, -1)  # WM_CONTEXTMENU via keyboard
    try:
        wait_for(visible, "edit context menu")
    finally:
        user.PostMessageW(field, 0x1f, 0, 0)  # WM_CANCELMODE
    # A menu window may become invisible while the originating EDIT is
    # still in its modal menu loop. Wait for keyboard input to resume.
    class ThreadInfo(C.Structure):
        _fields_ = [("size", W.DWORD), ("flags", W.DWORD),
                    ("active", W.HWND), ("focus", W.HWND),
                    ("capture", W.HWND), ("menu", W.HWND),
                    ("move", W.HWND), ("caret", W.HWND), ("rect", W.RECT)]

    def ready():
        state = ThreadInfo(C.sizeof(ThreadInfo))
        assert user.GetGUIThreadInfo(thread, C.byref(state))
        return not (state.flags & 0x1c) and state.focus == field and not visible()

    wait_for(ready, "edit focus after the context menu closes")


def quantities(handle, send, text):
    def edit(value):
        v = C.create_unicode_buffer(value)
        send(21, 0x0c, 0, C.addressof(v))

    def enter():
        send(0, 0x100, 13)

    assert text(21) == "¥128.50", text(21)
    assert text(31) == "12 件" and text(41) == "5.00%"
    assert text(12) == "¥1,464.90", text(12)
    send(21, 0x201, 1, (12 << 16) | 18)
    send(21, 0x202, 0, (12 << 16) | 18)
    wait_for(lambda: text(21) == "128.5", "focus did not restore raw numeric text")
    assert send(21, 0xb0) == 5 << 16, "first click should select the whole draft"
    send(21, 0x102, ord("7"))
    assert text(21) == "7"
    send(21, 0x102, 26)
    assert text(21) == "128.5", text(21)
    send(21, 0x102, 25)
    assert text(21) == "7", text(21)
    send(0, 0x100, 27)
    assert text(21) == "128.5"
    send(21, 0x203, 1, (12 << 16) | 18)
    assert send(21, 0xb0) == 5 << 16, "double-click selection"
    edit_menu(handle(21))
    edit("(10+5)*2")
    enter()
    assert text(21) == "30", text(21)
    send(0, 0x100, 38)
    assert text(21) == "30.1", text(21)
    send(0, 0x100, 33)
    assert text(21) == "40.1"
    send(21, 0x10d)
    edit("输入")
    assert text(21) == "输入" and text(27) != "请检查数字或表达式"
    edit("１．２５ｅ３")
    send(21, 0x10e)
    enter()
    assert text(21) == "1250", text(21)
    edit("1/0")
    enter()
    assert text(21) == "1/0" and text(27) == "除数不能为零", text(27)
    send(0, 0x100, 27)
    assert text(21) == "1250", text(21)
    send(23, 0x201, 1, (14 << 16) | 11)
    # A synthetic button-down does not move the user's physical cursor.
    # Report its position in client space while the native button owns capture.
    for _ in range(14):
        send(23, 0x200, 1, (14 << 16) | 11)
        time.sleep(.055)
    held = float(text(21).replace("¥", "").replace(",", ""))
    send(23, 0x202, 0, (14 << 16) | 11)
    time.sleep(.13)
    after = text(21)
    assert held > 1250.1 and float(after.replace("¥", "").replace(",", "")) == held, (held, after)
    time.sleep(.16)
    assert text(21) == after
    send(7, 0xf5)
    wait_for(lambda: handle(24), "compact control")
    send(24, 0xf5)
    wait_for(lambda: handle(23), "open compact control")
    for _ in range(3):
        send(7, 0xf5)
        assert handle(22) and handle(23)
    send(7, 0xf5)
    assert not handle(22)
    print("ok  Windows numeric focus, edit menu, undo/redo, expressions, full-width composition, validation, keys, hold, six placements")


def inbox(handle, send, text):
    assert text(110) == "核对设计稿中的间距"
    user = C.WinDLL("user32")
    user.GetWindowRect.argtypes = [W.HWND, C.POINTER(W.RECT)]
    user.ScreenToClient.argtypes = [W.HWND, C.POINTER(W.POINT)]
    r = W.RECT()
    assert user.GetWindowRect(handle(112), C.byref(r))
    point = W.POINT((r.left + r.right) // 2, (r.top + r.bottom) // 2)
    assert user.ScreenToClient(handle(0), C.byref(point))
    send(0, 0x205, 0, (point.y << 16) | point.x)
    wait_for(lambda: handle(101), "right click")
    send(0, 0x100, 27)
    wait_for(lambda: handle(112), "dismiss context actions")
    send(106, 0xf5)
    wait_for(lambda: handle(101), "open left")
    send(101, 0xf5)
    wait_for(lambda: handle(106) and text(111) == "重要", "flagging")
    send(106, 0xf5)
    wait_for(lambda: handle(100), "delete button")
    send(100, 0xf5)
    send(109, 0xf5)
    send(108, 0xf5)
    wait_for(lambda: handle(100), "cancel async")
    send(100, 0xf5)
    send(109, 0xf5)
    send(109, 0xf5)
    wait_for(lambda: not handle(110), "remove row")
    send(5, 0xf5)
    wait_for(lambda: handle(106) and text(111) == "重要", "restore row")
    print("ok  Windows SwipeAction right-click, open, flag, confirm, async cancel, remove and restore")


if __name__ == "__main__":
    inspect_window(sys.argv[1], 21, quantities)
    inspect_window(sys.argv[2], 106, inbox)
