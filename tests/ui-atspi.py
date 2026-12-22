"""Run in an isolated GTK test session with Postcard or --prism open."""
import pyatspi
import time
import sys

prism = "--prism" in sys.argv
title = "Jalium 光谱透镜" if prism else "Jalium 光景"

def walk(node):
    yield node
    for child in node:
        yield from walk(child)

def find(labels=False):
    desktop = pyatspi.Registry.getDesktop(0)
    for app in desktop:
        for window in app:
            if window.name == title:
                return {item.name:item for item in walk(window) if item.name and (labels or item.getRole()!=pyatspi.ROLE_LABEL)}
    return {}

if prism:
    def expect(name, state=None, active=True):
        for _ in range(70):
            node = find().get(name)
            if node and (state is None or node.getState().contains(state) == active):
                return node
            time.sleep(.08)
        raise AssertionError((name, state, active, list(find())))

    def click(name):
        assert expect(name).queryAction().doAction(0), name

    def value(n):
        for _ in range(50):
            if str(n) in find(labels=True):
                return
            time.sleep(.08)
        raise AssertionError((n, list(find(labels=True))))

    expect("系统", pyatspi.STATE_PRESSED)
    expect("液态玻璃", pyatspi.STATE_PRESSED)
    assert expect("增大模糊").getRole() == pyatspi.ROLE_PUSH_BUTTON
    expect("减小模糊")
    click("深色")
    expect("深色", pyatspi.STATE_PRESSED)
    expect("系统", pyatspi.STATE_PRESSED, False)
    click("云母")
    expect("云母", pyatspi.STATE_PRESSED)
    value(40)
    click("增大模糊")
    value(44)
    click("增大模糊")
    value(48)
    expect("增大模糊", pyatspi.STATE_SENSITIVE, False)
    click("亚克力")
    expect("亚克力", pyatspi.STATE_PRESSED)
    expect("增大模糊", pyatspi.STATE_SENSITIVE)
    click("播放")
    click("暂停")
    click("继续")
    expect("暂停")
    click("重置")
    expect("系统", pyatspi.STATE_PRESSED)
    expect("液态玻璃", pyatspi.STATE_PRESSED)
    expect("播放")
    print("ok  Prism AT-SPI labels, selection, disabled limit, play, pause, resume, reset")
    sys.exit(0)

for _ in range(40):
    nodes = find()
    if "落日" in nodes:
        break
    time.sleep(.1)
print([(name,node.getRoleName()) for name,node in nodes.items()])
assert nodes["显示飞鸟"].getState().contains(pyatspi.STATE_CHECKED)
assert nodes["题字"].getState().contains(pyatspi.STATE_EDITABLE)
assert nodes["题字"].queryEditableText().setTextContents("山河入梦")
assert nodes["落日"].queryAction().doAction(0)
time.sleep(.55)
nodes=find()
assert nodes["题字"].queryText().getText(0,4)=="山河入梦"
assert nodes["落日"].getState().contains(pyatspi.STATE_PRESSED)
assert nodes["显示飞鸟"].queryAction().doAction(0)
time.sleep(.55)
assert not find()["显示飞鸟"].getState().contains(pyatspi.STATE_CHECKED)
assert nodes["恢复默认"].queryAction().doAction(0)
time.sleep(.55)
assert find()["题字"].queryText().getText(0,4)=="山海之间"
print("ok  AT-SPI label, editable text, announcement state and activation")
