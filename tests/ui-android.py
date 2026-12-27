"""Exercise packaged UI examples on a disposable JaliumUI Android emulator.

Install the eight x64 examples plus tests/ui-text-box-clip.jal and
tests/ui-pointer-series.jal before use.
Specify case names to run a subset of the installed apps. No emulator
or physical device is chosen implicitly. Use the API 35, English, 450 x 860
DIP portrait profile for the DocumentsUI interaction.
"""
import argparse
import io
from pathlib import Path
import re
import subprocess
import time
import xml.etree.ElementTree as ET


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--serial", required=True)
parser.add_argument("--port", default="5037")
parser.add_argument("--screenshots", type=Path)
parser.add_argument("cases", nargs="*")
args = parser.parse_args()
assert re.fullmatch("emulator-[0-9]+", args.serial)
package = ""
picker = "com.android.documentsui.picker.PickActivity"
nodes = []


def adb(*command):
    return subprocess.check_output(["adb", "-P", args.port, "-s", args.serial, *map(str, command)], timeout=40)


def shell(*command):
    return adb("shell", *command).decode("utf8").strip()


def focused():
    return shell("dumpsys window | grep mCurrentFocus")


def wait_for(predicate):
    for _ in range(75):
        if predicate():
            return
        time.sleep(.15)
    raise AssertionError(focused())


def refresh():
    global nodes
    time.sleep(.3)
    assert package in focused() or picker in focused()
    path = "/data/local/tmp/jalium-ui-nodes.xml"
    shell("uiautomator", "dump", path)
    doc = ET.fromstring(adb("exec-out", "cat", path))
    nodes = [dict(n.attrib) for n in doc.iter("node") if n.get("package") == package
             or n.get("package", "").endswith(".documentsui")]
    assert nodes
    assert not any("Jalium 无法显示" in n["text"] for n in nodes)


def start(example):
    global package
    package = "org.jalium.m16." + example
    shell("am", "start", "-S", "-W", "-n", package + "/org.jalium.mobile.Main")
    wait_for(lambda: package in focused())
    time.sleep(.6)
    refresh()


def field(name, kind="", index=0):
    found = [n for n in nodes if name in (n["text"], n["content-desc"])
             and (not kind or n["class"].endswith("." + kind))]
    assert len(found) > index, (name, kind, [(n["text"], n["content-desc"]) for n in nodes])
    return found[index]


def center(n):
    x, y, r, b = map(int, re.findall(r"\d+", n["bounds"]))
    return (x+r)//2, (y+b)//2


def input_event(*cmd):
    front = focused()
    assert package in front or picker in front, front
    shell("input", *cmd)
    time.sleep(.2)


def click(name, kind="Button", index=0):
    n = field(name, kind, index)
    assert n["enabled"] == "true", n
    input_event("tap", *center(n))


def capture(name):
    if args.screenshots:
        assert package in focused()
        args.screenshots.mkdir(parents=True, exist_ok=True)
        (args.screenshots / (name+".png")).write_bytes(adb("exec-out", "screencap", "-p"))


def ranges():
    start("ranges")
    assert len([n for n in nodes if n["class"].endswith(".SeekBar")]) == 4
    assert all("\t" not in n["content-desc"] for n in nodes)
    capture("day")
    x, y = center(field("预览时间（小时）", "SeekBar"))
    input_event("swipe", x, y, 42, y, 490)
    refresh()
    field("00:00")
    capture("night")
    click("正午")
    refresh()
    field("12:00")
    low = center(field("日照区间（小时）（下限）", "SeekBar"))
    high = center(field("日照区间（小时）（上限）", "SeekBar"))
    input_event("swipe", *low, (low[0]+high[0])//2, low[1], 420)
    refresh()
    moved = center(field("日照区间（小时）（下限）", "SeekBar"))
    assert low[0] < moved[0] < high[0] and high == center(field("日照区间（小时）（上限）", "SeekBar"))
    capture("range")


def intervals():
    start("intervals")
    assert field("30 秒", "RadioButton")["checked"] == "true"
    click("15 秒", "RadioButton")
    click("单轮", "CheckBox")
    refresh()
    field("00:15")
    assert field("持续循环", "CheckBox")["checked"] == "true"
    assert field("30 秒", "RadioButton")["checked"] == "false"
    click("加 5 秒")
    click("深色")
    refresh()
    field("00:20")
    click("开始")
    time.sleep(1.35)
    input_event("tap", *center(field("暂停")))
    refresh()
    field("已暂停")
    assert any(re.fullmatch("00:1[0-9]", n["text"]) for n in nodes)
    capture("timer")


def quantities():
    start("quantities")
    assert field("单价", "EditText")["text"] == "¥128.50"
    field("¥1,464.90")
    click("增大数值", index=1)
    refresh()
    assert field("数量", "EditText")["text"].startswith("13")
    field("¥1,586.98")
    click("重置")
    refresh()
    assert field("数量", "EditText")["text"] == "12 件"
    capture("amounts")
    click("可编辑")
    refresh()
    field("只读")
    click("单价", "EditText")
    input_event("text", "32")
    input_event("keyevent", "PAGE_DOWN")
    refresh()
    assert field("单价", "EditText")["text"] == "128.5"
    for name in ("减小数值", "增大数值"):
        assert field(name, "Button")["enabled"] == "false"
    # Focus a fresh editable amount with a hardware keyboard. The IME
    # can cover settings after the tap, use no more screen coordinates.
    start("quantities")
    click("单价", "EditText")
    input_event("keycombination", 113, 29)
    input_event("text", "30")
    input_event("keyevent", "ENTER")
    for key, expected in [
            (("keyevent", "PAGE_DOWN"), "20"),
            (("keyevent", "PAGE_UP"), "30"),
            (("keyevent", "DPAD_UP"), "30.1"),
            (("keyevent", "DPAD_DOWN"), "30"),
            (("keycombination", 113, 122), "0"),
            (("keycombination", 113, 123), "99999999")]:
        input_event(*key)
        refresh()
        amount = field("单价", "EditText")
        assert amount["focused"] == "true" and amount["text"] == expected, (key, amount)
        assert (field("减小数值", "Button")["enabled"] == "false") == (expected == "0")
        assert (field("增大数值", "Button")["enabled"] == "false") == (expected == "99999999")
    capture("amount-boundary")


def inbox():
    start("inbox")
    title = "核对设计稿中的间距"
    row = field(title, "Button")
    x, y = center(row)
    input_event("swipe", x+120, y, x-124, y, 450)
    refresh()
    field("删除", "Button")
    field("收起", "Button")
    capture("swipe")
    click("标记")
    refresh()
    assert len([n for n in nodes if n["text"] == "重要"]) == 2
    click("展开操作")
    refresh()
    click("删除")
    refresh()
    field("删除此项？")
    click("取消")
    refresh()
    field("取消标记", "Button")
    click("收起")
    refresh()
    field(title, "Button")


def series():
    start("series")
    title = next(n["content-desc"] for n in nodes if n["content-desc"].startswith("收支图，"))
    field("周一", "TextView")
    click(title)
    for key, visible in [("EQUALS", False), ("MINUS", True), ("NUMPAD_ADD", False), ("KEYCODE_0", True)]:
        input_event("keyevent", key)
        refresh()
        assert field(title)["focused"] == "true", key
        assert any(n["text"] == "周一" for n in nodes) == visible, key
    input_event("keyevent", "ESCAPE")
    input_event("keyevent", "DPAD_RIGHT")
    input_event("keyevent", "ENTER")
    refresh()
    field("12", "TextView")
    click("＋10 元")
    refresh()
    field("22", "TextView")
    previous = field("面积图", "Button")["selected"]
    click("面积图")
    click("加一天")
    refresh()
    assert field("面积图", "Button")["selected"] != previous
    click("减一天")
    click("排序")
    refresh()
    capture("chart")


def interactions():
    start("interactions")
    click("柱状图", "RadioButton")
    click("周末排班", "CheckBox")
    refresh()
    assert field("柱状图", "RadioButton")["checked"] == "true"
    assert field("周末排班", "CheckBox")["checked"] == "true"
    capture("schedule")
    click("任务")
    refresh()
    capture("tasks")
    click("待办")
    refresh()
    assert len([n for n in nodes if n["class"].endswith(".Button")]) >= 5
    capture("todo")


def textbox():
    start("textbox")
    search = field("搜索文件", "EditText")
    assert search["text"] == "按名称搜索文件", search
    assert field("工作区", "EditText")["enabled"] == "false"
    click("搜索文件", "EditText")
    input_event("text", "alpha.beta")
    input_event("keycombination", 113, 29)  # Ctrl+A selects the committed text.
    for label in ("下划线", "自绘外框", "描边"):
        input_event("keyevent", 66)
        refresh()
        current = field("搜索文件", "EditText")
        assert current["text"] == "alpha.beta" and current["focused"] == "true", current
        assert any(n["text"].startswith(label) for n in nodes)
    input_event("text", "gamma")
    refresh()
    assert field("搜索文件", "EditText")["text"] == "gamma"
    click("只读路径", "EditText")
    input_event("text", "notallowed")
    refresh()
    assert field("只读路径", "EditText")["text"] == "src/main.jal"
    assert field("搜索文件", "EditText")["text"] == "gamma"
    capture("field")


def uitextboxclip():
    start("uitextboxclip")
    box = field("Value", "EditText")
    assert box["focused"] == "true" and box["text"] == "测试裁剪范围", box
    # 320 dpi. Use control geometry for the window's on-screen origin.
    cx, cy = center(field("切换可见范围", "Button"))
    x, y = cx - 216, cy - 284
    assert box["bounds"] == f"[{x+208},{y+104}][{x+560},{y+168}]", box
    initial = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
    input_event("text", initial)
    for i, (dx, dy) in enumerate(((104, 140), (612, 140), (252, 90), (252, 182))):
        input_event("tap", x+dx, y+dy)
        input_event("text", i)
    refresh()
    assert field("Value", "EditText")["text"] == initial+"0123"
    capture("cropped")
    input_event("tap", x+286, y+140)
    input_event("text", 4)
    refresh()
    before = field("Value", "EditText")["text"]
    assert before.replace("4", "") == initial+"0123" and 0 < before.index("4") < len(initial)
    click("切换可见范围")
    input_event("text", 5)
    refresh()
    after = field("Value", "EditText")
    assert after["bounds"] == f"[{x+48},{y+80}][{x+648},{y+192}]", after
    assert after["text"] == before.replace("4", "45"), after
    capture("revealed")


def workbook_keys():
    start("workbook")
    # The first quantity is an ordinary drawn cell. Use its text bounds,
    # not a device pixel coordinate, to enter the keyboard handle.
    input_event("tap", *center(field("260", "TextView")))
    input_event("keyevent", "F2")
    refresh()
    assert field("数量", "EditText")["text"] == "260"
    for n in ("17", "567", "1089", "404", "279"):
        # Keep the next key close to the prior change notification. A
        # display tick must never restore the old value between keystrokes.
        assert package in focused()
        shell(f"input keycombination 113 29; input text {n}")
        refresh()
        assert field("数量", "EditText")["text"] == n
    input_event("keyevent", "TAB")
    refresh()
    assert field("1 行  单价（元）  2.80")["focused"] == "true"
    input_event("keycombination", 59, 61)  # Shift+Tab
    input_event("keycombination", 113, 31)  # Ctrl+C
    input_event("keyevent", "DPAD_DOWN")
    input_event("keycombination", 113, 50)  # Ctrl+V
    refresh()
    assert field("2 行  数量  279")["focused"] == "true"
    field("279", "TextView", 1)
    capture("clipboard")
    input_event("keycombination", 113, 54)  # Ctrl+Z
    refresh()
    field("2 行  数量  42")
    input_event("text", "517")
    refresh()
    assert field("数量", "EditText")["text"] == "517"
    input_event("keyevent", "ESCAPE")
    refresh()
    field("2 行  数量  42")
    field("1 / 2")


def workbook():
    from openpyxl import load_workbook
    start("workbook")
    field("24 条记录")
    capture("sheet")
    click("导入")
    wait_for(lambda: picker in focused())
    input_event("keyevent", "BACK")
    wait_for(lambda: package in focused())
    refresh()
    field("24 条记录")
    click("导出")
    refresh()
    field("导出选项")
    click("Excel")
    time.sleep(1)
    refresh()
    click("保存文件")
    wait_for(lambda: picker in focused())
    refresh()
    # Give each new file its own name. Never replace a previous export.
    name = "JaliumQA" + str(time.monotonic_ns()) + ".xlsx"
    click("Jalium.xlsx", "EditText")
    input_event("keycombination", 113, 29)
    input_event("text", name)
    refresh()
    field(name, "EditText")
    click("SAVE")
    wait_for(lambda: package in focused())
    time.sleep(1)
    raw = adb("exec-out", "cat", "/sdcard/Download/" + name)
    assert len(raw) > 4096
    book = load_workbook(io.BytesIO(raw))
    sheet = book.active
    assert (sheet.max_row, sheet.max_column) == (25, 13)
    assert sheet["A2"].value == "柔白棉纸・A3" and sheet["C2"].value == 260
    assert sheet["F2"].value.strftime("%Y-%m-%d") == "2026-12-19" and sheet["G2"].value is True
    book.close()
    refresh()
    click("导入")
    wait_for(lambda: picker in focused())
    refresh()
    click(name, "TextView")
    wait_for(lambda: package in focused())
    time.sleep(1)
    refresh()
    field("确认导入")
    capture("preview")
    click("追加")
    refresh()
    field("1 / 4")
    click("下一页")
    refresh()
    field("2 / 4")
    capture("appended")


def uipointerseries():
    start("uipointerseries")
    field("Press 0 0")
    assert package in focused()
    shell("input tap 430 550; input tap 430 550")
    refresh()
    field("Press 2 0")
    shell("input tap 430 550; input tap 430 550; input tap 430 550")
    refresh()
    field("Press 3 0")
    shell("input tap 430 550; input tap 780 800")
    refresh()
    field("Press 1 0")
    click("Reset")
    refresh()
    field("Press 0 0")


assert shell("getprop", "ro.kernel.qemu") == "1"
assert re.fullmatch("JaliumUI[a-zA-Z0-9_-]*", shell("getprop", "ro.boot.qemu.avd_name"))
cases = {f.__name__: f for f in (ranges, intervals, quantities, inbox, series, interactions, textbox, uitextboxclip, workbook, workbook_keys, uipointerseries)}
for label in args.cases or list(cases):
    cases[label]()
    print("ok  Android", label, flush=True)
