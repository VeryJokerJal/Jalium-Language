"""Read UI Automation on the packaged examples, including native commands."""
import ctypes as C
from ctypes import wintypes as W
import subprocess
import sys
import time
from collections import namedtuple
from ui_win32 import inspect_window

Properties = namedtuple("Properties", "kind focusable enabled name value legacy description toggle selected focused")
probe = sys.argv[1]


def inspect(window, *ids, action="read"):
    result = subprocess.check_output([probe, str(window), action, *map(str, ids)],
                                     timeout=15, creationflags=subprocess.CREATE_NO_WINDOW)
    elements = {}
    for line in result.decode("utf-8").splitlines():
        if line:
            i, *data, end = line.split("\t")
            assert end == ""
            elements[int(i)] = Properties(*data)
    assert set(ids) == elements.keys()
    return elements


def check_ranges(handle, send, text):
    window = handle(0)
    values = inspect(window, 11, 21, 22, 31, 40)
    for i, name, value in [(11, "预览时间（小时）", "15.75"), (21, "日照区间（小时）（下限）", "6"),
                           (22, "日照区间（小时）（上限）", "19"), (31, "日光强度", "85"),
                           (40, "分时照度滚动条", "576")]:
        v = values[i]
        assert v.kind == ("50014" if i == 40 else "50015"), v
        assert v.enabled == v.focusable == "1" and v.name == name, v
        assert value == v.value == v.legacy, v
        assert "Home" in v.description and "End" in v.description
    assert "0 … 22" in values[21].description and "2 … 24" in values[22].description
    inspect(window, 21, action="focus")
    send(0, 0x100, 39)
    updated = inspect(window, 21)[21]
    assert updated.focused == "1" and updated.value == updated.legacy == "7", updated
    inspect(window, 40, action="focus")
    send(0, 0x100, 36)
    assert inspect(window, 40)[40].value == "0" and text(50) == "00:00"
    print("ok  UIA range roles, decimal values, bounds, focus, arrows and Home")


def check_intervals(handle, send, text):
    window = handle(0)
    values = inspect(window, 20, 21, 23, 50, 51)
    assert values[20].kind == values[21].kind == "50013"
    assert values[20].selected == "0" and values[21].selected == "1"
    assert values[23].kind == "50002" and values[23].toggle == "0"
    assert values[50].kind == "50000" and values[50].enabled == "1" and values[51].enabled == "0"
    for state in ("1", "2", "0"):
        inspect(window, 23, action="toggle")
        assert inspect(window, 23)[23].toggle == state
    inspect(window, 31, action="invoke")
    for _ in range(60):
        if text(10) == "00:35":
            break
        time.sleep(.025)
    assert text(10) == "00:35"
    print("ok  UIA selected radio, disabled button, tri-state toggle cycle and Invoke")


def check_quantities(handle, send, text):
    values = inspect(handle(0), 21, 31, 41)
    for i, name, value in [(21, "单价", "¥128.50"), (31, "数量", "12 件"), (41, "优惠比例", "5.00%")]:
        v = values[i]
        assert v.name == name and v.focusable == "1" and v.kind == "50004", v
        assert v.value == v.legacy == value, v
    print("ok  UIA editable field names and formatted values")


def check_workbook(handle, send, text):
    window = handle(0)
    # Cell IDs depend on the number of labels which fit this viewport.
    ids = [i for i in range(1032, 1120) if handle(i)][:16]
    values = inspect(window, 1001, *ids)
    assert values[1001].kind == "50036" and "采购明细" in values[1001].name
    assert "Ctrl+F" in values[1001].description and "F2" in values[1001].description
    assert any(v.kind == "50029" and "柔白棉纸" in v.name for v in values.values())
    assert any(v.kind == "50034" and v.name == "1" for v in values.values())
    inspect(window, 1001, action="focus")
    send(0, 0x100, 39)
    current = inspect(window, 1001)[1001]
    assert current.focused == "1" and current.name != values[1001].name, current
    print("ok  UIA table, row header, data item, shortcuts and current-cell announcements")


def check_inbox(handle, send, text):
    v = inspect(handle(0), 112)[112]
    assert v.focusable == "1" and v.name == "核对设计稿中的间距", v
    assert "Alt+" in v.description and "Shift+F10" in v.description and "Esc" in v.description
    print("ok  UIA swipe row and alternative keyboard actions")


def check_series(handle, send, text):
    window = handle(0)
    user = C.WinDLL("user32", use_last_error=True)
    user.PostMessageW.argtypes = [W.HWND, W.UINT, W.WPARAM, W.LPARAM]
    # Post to the native focus target so the actual child message loop
    # processes standard and numeric keypad codes.
    inspect(window, 40, action="focus")
    assert text(30) == "周一"
    for key, visible in [(187, False), (189, True), (107, False), (96, True), (187, False), (48, True)]:
        assert user.PostMessageW(handle(40), 0x100, key, 1)
        assert user.PostMessageW(handle(40), 0x101, key, 0xc0000001)
        for _ in range(80):
            if bool(handle(30)) == visible:
                break
            time.sleep(.025)
        assert bool(handle(30)) == visible, key
        assert inspect(window, 40)[40].focused == "1"
    print("ok  UIA focused plot, zoom, keypad and reset")


if __name__ == "__main__":
    _, _, ranges, intervals, quantities, workbook, inbox, *series = sys.argv
    inspect_window(ranges, 11, check_ranges)
    inspect_window(intervals, 20, check_intervals)
    inspect_window(quantities, 21, check_quantities)
    inspect_window(workbook, 1001, check_workbook)
    inspect_window(inbox, 112, check_inbox)
    for exe in series:
        inspect_window(exe, 40, check_series)
