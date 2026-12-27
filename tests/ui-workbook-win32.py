"""Exercise the purchase workbook using only the child controls of our own process."""
import ctypes as C
from ctypes import wintypes as W
import sys
import time
from ui_win32 import inspect_window


def verify(handle, send, text):
    user = C.WinDLL('user32')
    user.GetDpiForWindow.argtypes = [W.HWND]
    user.GetClientRect.argtypes = [W.HWND, C.POINTER(W.RECT)]
    dpi = user.GetDpiForWindow(handle(0))
    rect = W.RECT()
    assert user.GetClientRect(handle(0), C.byref(rect))
    width = round(rect.right*96/dpi)
    height = round(rect.bottom*96/dpi)
    left = 24 if width >= 820 else 16
    top = 114 if width >= 820 and height >= 510 else 108 if height >= 510 else 88

    def wait(test, label):
        for _ in range(120):
            if test():
                return
            time.sleep(.025)
        raise AssertionError(label)

    def click(x, y):
        pt = round(y*dpi/96) << 16 | round(x*dpi/96)
        send(0, 0x201, 1, pt)
        send(0, 0x202, 0, pt)

    def enter(number, value):
        data = C.create_unicode_buffer(value)
        send(number, 12, 0, C.addressof(data))

    def key(code):
        send(0, 0x100, code)

    def action(i):
        send(i, 0xf5)

    def opened(i):
        return bool(handle(i) and user.IsWindowVisible(handle(i)))

    print("stock", width, height, dpi, text(36), text(35), text(38), text(1001))
    assert text(36) == '24 条记录'
    assert text(35) == '1 / 2'
    action(35)
    wait(lambda: opened(81), 'page number')
    enter(81, '0')
    key(13)
    assert '请输入' in text(84)
    enter(81, '2')
    action(82)
    wait(lambda: opened(35) and text(35) == '2 / 2', 'jump to page 2')
    action(31)
    wait(lambda: text(35) == '1 / 2', 'previous page')
    print('ok  Windows page input and range validation')
    click(left+355, top+60)
    key(113)
    wait(lambda: opened(1002), 'F2 editor')
    assert text(1002) == '260', text(1002)
    enter(1002, '-10')
    key(13)
    assert opened(1002) and text(1008) == '数值低于允许范围', text(1008) if handle(1008) else 'no error'
    enter(1002, '280')
    key(13)
    wait(lambda: not opened(1002), 'commit number')
    if width >= 460:
        assert '2,229' in text(38), text(38)
    action(25)
    if width >= 460:
        assert '2,209' in text(38)
    action(26)
    click(left+306, top+60)
    wait(lambda: opened(1561), 'choice list')
    action(1561)
    wait(lambda: not opened(1002), 'commit choice')
    click(left+306, top+60)
    wait(lambda: opened(1002), 'editable combo')
    send(1002, 0x10d)  # Begin composition. Intermediate text is local.
    enter(1002, '手工纸')
    send(1002, 0x10e)
    key(13)
    wait(lambda: not opened(1002), 'accept typed text')
    key(38)
    assert '手工纸' in text(1001), text(1001)
    action(25)
    if width >= 840:
        click(left+771, top+60)
        wait(lambda: opened(1002), 'open calendar')
        assert text(1002) == '2026-12-19'
        assert user.PostMessageW(W.HWND(handle(1002)), 0x100, 39, 1)
        wait(lambda: text(1002) == '2026-12-20', 'right in calendar')
        key(27)
        key(27)
        click(left+771, top+18)
        wait(lambda: opened(1689), 'open date filter')
        action(1689)
        wait(lambda: opened(1701) and text(1701) == '按年月日选择', 'date predicates')
        action(1701)
        action(1692)
        action(1708)
        action(1708)
        assert text(1700) == '2026年12月19日', text(1700)
        action(1700)
        action(1687)
        wait(lambda: text(36) == '4 条记录', 'apply date filter')
        action(27)
        wait(lambda: text(36) == '24 条记录', 'clear filter')
        print('ok  Windows date filter and drill-down')
    action(20)
    wait(lambda: opened(1681), 'find')
    enter(1681, '装帧布')
    wait(lambda: '1 / 1' in text(1689), 'search result')
    key(27)
    action(22)
    if width >= 820:
        wait(lambda: opened(304) and '分类' in text(304), 'grouping panel')
        action(28)
        time.sleep(.27)
        action(28)
        action(307)
        wait(lambda: not opened(304), 'remove grouping')
    else:
        action(22)
    action(12)
    wait(lambda: opened(1002), 'new item')
    enter(1002, '黑色卡纸')
    key(13)
    wait(lambda: text(36) == '25 条记录', 'commit new item')
    action(25)
    wait(lambda: text(36) == '24 条记录', 'undo insertion')
    action(11)
    wait(lambda: opened(204), 'format picker')
    action(209)
    wait(lambda: opened(231) and opened(238), 'export options')
    action(231)
    action(235)
    action(238)
    action(209)
    wait(lambda: opened(204) and '当前页' in text(211) and '显示格式' in text(211), 'export scope')
    action(204)
    wait(lambda: opened(208), 'workbook writer')
    key(27)
    wait(lambda: not opened(208), 'escape')
    print('ok  Windows grid editing, error correction, choice, history, totals, find, grouping, insertion, workbook export preparation')


if __name__ == '__main__':
    C.WinDLL('user32').SetProcessDpiAwarenessContext(C.c_void_p(-4))
    inspect_window(sys.argv[1], 1001, verify)
