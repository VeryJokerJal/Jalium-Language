"""Exercise real GTK windows with AT-SPI and XTest on a private X display.

Run in the directory containing ./vulkan, controls.so and the .jsc examples:
GTK_A11Y=atspi GDK_BACKEND=x11 xvfb-run -a -s '-screen 0 1152x800x24' \
    dbus-run-session -- python3 path/to/tests/ui-gtk.py ranges quantities ...
Requires xdotool, ffmpeg and the Python gi Atspi bindings. Uses an isolated
display because the test changes focus, pointer position and clipboard.
"""
import os
import subprocess as sp
import sys
import time
import tempfile
import zipfile
from pathlib import Path

import gi
gi.require_version("Atspi", "2.0")
from gi.repository import Atspi as A, GLib


def x(*cmd):
    return sp.check_output(["xdotool", *map(str, cmd)], text=True, timeout=5).strip()


def pump(seconds=.12):
    until = time.monotonic() + seconds
    context = GLib.MainContext.default()
    while time.monotonic() < until:
        while context.pending():
            context.iteration(False)
        time.sleep(.01)


def children(widget):
    widget.clear_cache()
    for i in range(widget.get_child_count()):
        child = widget.get_child_at_index(i)
        if child:
            yield child


def nodes(widget):
    for child in children(widget):
        yield child
        yield from nodes(child)


def shot(name):
    pump(.22)
    size = x("getwindowgeometry", wid).split()[-1]
    sp.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-f", "x11grab",
            "-draw_mouse", "0", "-video_size", size, "-i", os.environ["DISPLAY"],
            "-frames:v", "1", "-threads", "1", "-y", f"{case}-{name}.png"],
           check=True, timeout=12)


def find(name, role="", *, prefix=False, wait=2, bounds=False):
    until = time.monotonic() + wait
    while True:
        visible = []
        try:
            for w in nodes(app):
                label, tag = w.get_name(), w.get_role_name()
                if label and (not role or tag == role):
                    if label.startswith(name) if prefix else label == name:
                        return w.get_extents(A.CoordType.WINDOW) if bounds else w
                    visible.append(label)
        except GLib.Error as error:
            # A popup can replace all of its AT-SPI objects between two calls.
            # Retry only that race, from the application root, within this wait.
            if (error.domain != "atspi_error" or "Object does not exist at path" not in error.message
                    or time.monotonic() >= until):
                raise
        if time.monotonic() >= until:
            raise AssertionError((case, role, name, visible[:35]))
        pump(.09)


def center(name, role="push button"):
    rect = find(name, role, bounds=True)
    assert rect.width and rect.height, (name, rect.width, rect.height)
    # Xvfb has no window manager. GTK positions client decorations around
    # the AT-SPI client area. All chosen points are inset from the edges.
    return (rect.x + rect.width // 2 + border, rect.y + rect.height // 2 + border)


def click(name, role="push button"):
    x("mousemove", *center(name, role), "click", 1)
    pump(.18)


def drag(start, dest):
    x("mousemove", *start, "mousedown", 1)
    pump(.06)
    for i in range(1, 9):
        x("mousemove", *(round(a + (b - a) * i / 8) for a, b in zip(start, dest)))
        pump(.02)
    x("mouseup", 1)
    pump(.36)


def key(*names):
    x("key", "--delay", 70, *names)
    pump(.18)


def enter(text):
    key("ctrl+a")
    x("type", "--delay", 40, text)
    pump(.16)


def active(name, role):
    return find(name, role).get_state_set().contains(A.StateType.CHECKED)


def ranges():
    time_name = "预览时间（小时）"
    low = "日照区间（小时）（下限）"
    high = "日照区间（小时）（上限）"
    bar = "分时照度滚动条"
    find(low + " 6 (0 … 22)")
    find(high + " 19 (2 … 24)")
    click("正午")
    find("12:00")
    click(time_name, "slider")
    key("Right")
    find(time_name + " 12.25 ", prefix=True)
    key("Home")
    find("00:00")
    shot("night")
    click("重置")
    start = center(low, "slider")
    width = center(high, "slider")[0] - start[0]
    drag(start, (start[0] + round(width * 6 / 13), start[1]))
    find(low + " 12 ", prefix=True)
    key("End")
    find(low + " 22 ", prefix=True)
    find(high + " 24 ", prefix=True)
    shot("limit")
    click("重置")
    find(bar + " 576 ", prefix=True)
    x("mousemove", *center(bar, "scroll bar"), "click", 5)
    pump(.35)
    assert not find(bar + " ", prefix=True).get_name().startswith(bar + " 576 ")


def quantities():
    def amount(value):
        widget = find("单价", "text")
        text = A.Text.get_text(widget, 0, A.Text.get_character_count(widget))
        assert text == value, (text, value)
    amount("¥128.50")
    click("单价", "text")
    amount("128.5")
    enter("10+5")
    key("Return")
    amount("15")
    key("Up")
    amount("15.1")
    enter("1/0")
    key("Return")
    find("除数不能为零", "label")
    amount("1/0")
    shot("invalid")
    key("Escape")
    amount("15.1")
    click("数量")
    find("数量", "text")
    click("单价")
    amount("¥15.10")


def intervals():
    assert active("30 秒", "radio button")
    click("15 秒", "radio button")
    find("00:15")
    assert active("15 秒", "radio button") and not active("30 秒", "radio button")
    click("单轮", "check box")
    click("加 5 秒")
    find("00:20")
    click("开始")
    find("计时中")
    find("00:19", wait=3)
    click("暂停")
    find("已暂停")
    click("深色")
    shot("dark")


def inbox():
    click("切换选中状态", "check box")
    assert active("切换选中状态", "check box")
    click("切换选中状态", "check box")
    assert not active("切换选中状态", "check box")
    pt = center("核对设计稿中的间距")
    drag(pt, (pt[0] - 124, pt[1]))
    find("删除", "push button")
    shot("open")
    key("Escape")
    find("展开操作")
    click("新待办内容", "text")
    enter("Finish QA")
    click("新增")
    find("Finish QA")


def workbook():
    find("采购明细", "table")
    click("260", "table cell")
    key("F2")
    enter("321")
    key("Return")
    find("321", "table cell")
    shot("edit")
    key("ctrl+z")
    find("260", "table cell")
    click("下一页")
    find("2 / 2")
    click("上一页")
    find("1 / 2")
    click("柔白棉纸・A3", "table cell")
    key("F2")
    enter("Cancel")
    key("Escape")
    find("柔白棉纸・A3", "table cell")
    documents()


def pick(dialog, path=None):
    for _ in range(50):
        pump(.07)
        try:
            target = x("search", "--onlyvisible", "--pid", proc.pid, "--name", dialog).splitlines()[-1]
            if target != wid:
                break
        except (sp.CalledProcessError, IndexError):
            continue
    else:
        raise AssertionError(("missing dialog", dialog, x("search", "--onlyvisible", "--pid", proc.pid)))
    x("windowfocus", target)
    pump(.15)
    if path is None:
        key("Escape")
    else:
        key("ctrl+l" if dialog == "打开文件" else "ctrl+a")
        x("type", "--delay", 15, str(path))
        pump(.3)
        key("Return")
    pump(.6)
    x("windowfocus", wid)


def documents():
    click("260", "table cell")
    key("ctrl+c")
    find("已复制", prefix=True)
    click("42", "table cell")
    key("ctrl+v")
    find("已粘贴", prefix=True)
    key("ctrl+z")
    find("42", "table cell")
    click("260", "table cell")
    key("ctrl+x")
    find("已剪切", prefix=True)
    key("ctrl+z")
    find("260", "table cell")
    click("导出")
    find("Excel")
    shot("formats")
    click("Excel")
    click("保存文件")
    pick("保存文件")
    with tempfile.TemporaryDirectory() as tmp:
        name = Path(tmp) / "procurement.xlsx"
        click("保存文件")
        pick("保存文件", name)
        assert name.stat().st_size > 4096
        with zipfile.ZipFile(name) as sheet:
            assert not sheet.testzip()
            assert "xl/worksheets/sheet1.xml" in sheet.namelist()
        click("导入")
        pick("打开文件", name)
        find("确认导入")
        shot("confirm")
        click("追加")
        find("48 条记录", prefix=True)
        find("1 / 4")
        shot("append")

def value(name):
    field = find(name, "text")
    return A.Text.get_text(field, 0, A.Text.get_character_count(field))


def text_box():
    click("搜索文件", "text")
    enter("alpha.beta")
    key("Home", "shift+Right", "shift+Right")
    for expected in ("下划线", "自绘外框", "描边"):
        key("Return")
        find(expected, "label", prefix=True)
        field = find("搜索文件", "text")
        assert field.get_state_set().contains(A.StateType.FOCUSED)
        assert value("搜索文件") == "alpha.beta"
        selection = A.Text.get_selection(field, 0)
        assert (selection.start_offset, selection.end_offset) == (0, 2)
    key("Tab")
    assert find("只读路径", "text").get_state_set().contains(A.StateType.FOCUSED)
    enter("ignored")
    assert value("只读路径") == "src/main.jal"
    shot("readonly")


def text_box_clip():
    toggle = "切换可见范围"
    # Get the content origin from a button with known scene coordinates.
    bx, by = center(toggle)
    def press(dx, dy):
        x("mousemove", bx - 108 + 24 + dx, by - 142 + 40 + dy, "click", 1)
        pump(.12)

    field = find("Value", "text")
    assert field.get_state_set().contains(A.StateType.FOCUSED)
    enter("ABCDEFGHIJKLMNOPQRSTUVWXYZ")
    key("Home", "ctrl+shift+Right")
    def check_selection():
        live = find("Value", "text")
        assert live.get_state_set().contains(A.StateType.FOCUSED)
        assert value("Value") == "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
        region = A.Text.get_selection(live, 0)
        assert (region.start_offset, region.end_offset) == (0, 26)

    for dx, dy in [(72, 26), (263, 26), (140, 7), (140, 48)]:
        press(dx, dy)
        check_selection()
    shot("clipped")
    click(toggle)
    check_selection()
    shot("expanded")
    click(toggle)
    check_selection()
    press(140, 26)
    assert A.Text.get_n_selections(find("Value", "text")) == 0
    key("Tab")
    assert find(toggle, "push button").get_state_set().contains(A.StateType.FOCUSED)


def series():
    chart = find("收支图", prefix=True)
    find("周一", "label")
    for _ in range(14):
        if chart.get_state_set().contains(A.StateType.FOCUSED):
            break
        key("Tab")
    assert chart.get_state_set().contains(A.StateType.FOCUSED)
    key("equal")
    assert all(w.get_name() != "周一" for w in nodes(app))
    key("minus")
    find("周一", "label")
    key("KP_Add", "KP_Add")
    assert all(w.get_name() != "周一" for w in nodes(app))
    key("0")
    find("周一", "label")
    click("加一天")
    find("周日", "label")
    click("面积图")
    click("每日目标")
    click("＋10 元")
    click("排序")
    pump(.55)
    shot("ordered")
    click("恢复视图")
    click("减一天")
    find("周六", "label")


def interactions():
    click("周末排班", "check box")
    assert active("周末排班", "check box")
    click("趋势图", "radio button")
    key("Right")
    assert active("柱状图", "radio button")
    click("每天可排工时", "text")
    enter("9-1")
    key("Return")
    click("柱状图", "radio button")
    assert value("每天可排工时") == "8.00"
    shot("hours")
    click("任务")
    shot("tasks")
    click("待办")
    shot("swipe")
    click("排期")
    assert value("每天可排工时") == "8.00"


def pointer_series():
    find("Press 0 0")
    x("mousemove", 240, 240, "click", "--repeat", 2, "--delay", 55, 1)
    find("Press 2 0")
    x("mousemove", 300, 240, "click", "--repeat", 3, "--delay", 55, 1)
    find("Press 3 0")
    click("Reset")
    find("Press 0 0")
    x("mousemove", 300, 240, "keydown", "Shift_L", "click", 1, "keyup", "Shift_L")
    find("Press 1 1")
    x("mousedown", 1, "mousemove", 425, 285)
    pump(.07)  # Give GTK a frame to deliver the drag before returning.
    x("mousemove", 300, 240, "mouseup", 1, "click", 1)
    find("Press 1 0")


A.init()
cases = {f.__name__.replace("_", "-"): f for f in
         (ranges, quantities, intervals, inbox, workbook, text_box, text_box_clip, series, interactions, pointer_series)}
for case in sys.argv[1:] or cases:
    assert Path(case + ".jsc").is_file(), case
    proc = sp.Popen(["./vulkan", case + ".jsc"])
    try:
        app = None
        for _ in range(90):
            pump(.1)
            assert proc.poll() is None, proc.returncode
            app = next((w for w in children(A.get_desktop(0))
                        if w.get_process_id() == proc.pid and w.get_child_count()), None)
            if app:
                break
        assert app is not None, "missing AT-SPI application"
        pump(.45)
        wid = x("search", "--onlyvisible", "--pid", proc.pid).splitlines()[-1]
        x("windowfocus", wid)
        border = 5
        shot("start")
        try:
            cases[case]()
            click("关闭窗口")
            assert proc.wait(timeout=6) == 0, proc.returncode
        except Exception:
            if proc.poll() is None:
                try:
                    shot("failure")
                except sp.SubprocessError:
                    pass
            raise
        print("ok  GTK", case, flush=True)
    finally:
        if proc.poll() is None:
            proc.terminate()
        proc.wait(timeout=4)
