"""Exercise the system pickers on a private, inactive Win32 desktop.

Run with python -B tests/ui-local-files-win32.py. Only the temporary
fixture selected here may be changed. No keyboard or mouse injection.
"""
import ctypes as C
from ctypes import wintypes as W
from pathlib import Path
import subprocess
import tempfile
import time
from ui_win32 import inspect_window
from ui_win32_desktop import private_desktop

ROOT = Path(__file__).resolve().parents[1]
user = C.WinDLL("user32", use_last_error=True)
callback = C.WINFUNCTYPE(W.BOOL, W.HWND, W.LPARAM)
user.GetDlgItem.argtypes = [W.HWND, C.c_int]
user.GetDlgItem.restype = W.HWND
user.GetWindowThreadProcessId.argtypes = [W.HWND, C.POINTER(W.DWORD)]
user.GetClassNameW.argtypes = [W.HWND, W.LPWSTR, C.c_int]
user.SendMessageTimeoutW.argtypes = [W.HWND, W.UINT, W.WPARAM, W.LPARAM,
                                      W.UINT, W.UINT, C.POINTER(C.c_size_t)]


class Gui(C.Structure):
    _fields_ = [("size", W.DWORD), ("flags", W.DWORD), ("active", W.HWND),
                ("focus", W.HWND), ("other", W.HWND * 4), ("caret", W.RECT)]


def check(fn, reason):
    end = time.monotonic() + 12
    while time.monotonic() < end:
        result = fn()
        if result:
            return result
        time.sleep(.03)
    raise AssertionError(reason)


def post(hwnd, msg, w=0, l=0):
    if not hwnd or not user.PostMessageW(W.HWND(hwnd), msg, W.WPARAM(w), W.LPARAM(l)):
        raise C.WinError(C.get_last_error())


def windows(parent, pid, target):
    found = []

    @callback
    def locate(h, _):
        owner = W.DWORD()
        user.GetWindowThreadProcessId(h, C.byref(owner))
        if owner.value == pid and user.IsWindowVisible(W.HWND(h)):
            name = C.create_unicode_buffer(128)
            user.GetClassNameW(h, name, len(name))
            if name.value == target:
                found.append(h)
        return True

    if parent:
        user.EnumChildWindows(W.HWND(parent), locate, 0)
    else:
        user.EnumWindows(locate, 0)
    return found


def file_security(path, protect=False):
    # Only change the fixture's own DACL. Keeping its existing rules and
    # disabling inheritance makes a plain file replacement easy to detect.
    api = C.WinDLL("advapi32")
    free = C.WinDLL("kernel32").LocalFree
    name = C.c_wchar_p(str(path))
    descriptor, acl = C.c_void_p(), C.c_void_p()
    assert api.GetNamedSecurityInfoW(name, 1, 4, None, None, C.byref(acl), None,
                                     C.byref(descriptor)) == 0
    try:
        assert acl.value
        if protect:
            flags = W.DWORD(0x80000004)  # PROTECTED_DACL_SECURITY_INFORMATION | DACL
            assert api.SetNamedSecurityInfoW(name, 1, flags, None, None, acl, None) == 0
            return
        text = C.c_wchar_p()
        assert api.ConvertSecurityDescriptorToStringSecurityDescriptorW(
            descriptor, 1, 4, C.byref(text), None)
        try:
            return text.value
        finally:
            free(C.cast(text, C.c_void_p))
    finally:
        free(descriptor)


def prepare_metadata(path):
    import msvcrt
    with path.open("rb") as file:
        flags = W.DWORD()
        h = W.HANDLE(msvcrt.get_osfhandle(file.fileno()))
        assert C.WinDLL("kernel32").GetVolumeInformationByHandleW(
            h, None, 0, None, None, C.byref(flags), None, 0)
    protected = bool(flags.value & 8)  # FILE_PERSISTENT_ACLS
    streams = bool(flags.value & 0x40000)  # FILE_NAMED_STREAMS
    if protected:
        file_security(path, True)
        acl = file_security(path)
    if streams:
        data = bytes(range(256)) * 2200
        extra = Path(str(path) + ":FixtureData")
        empty = Path(str(path) + ":FixtureEmpty")
        extra.write_bytes(data)
        empty.write_bytes(b"")
    info = path.stat()
    created = getattr(info, "st_birthtime_ns", info.st_ctime_ns)

    def check_metadata():
        info = path.stat()
        assert getattr(info, "st_birthtime_ns", info.st_ctime_ns) == created
        if protected:
            assert file_security(path) == acl
        if streams:
            assert extra.read_bytes() == data and empty.read_bytes() == b""
        print(f"ok  original creation time, DACL={protected}, named streams={streams}")

    return check_metadata


def verify(handle, send, text, pid, src):
    check_metadata = prepare_metadata(src)
    tid = user.GetWindowThreadProcessId(handle(0), None)

    def focused():
        info = Gui(size=C.sizeof(Gui))
        assert user.GetGUIThreadInfo(tid, C.byref(info))
        return info.focus == handle(3)

    def expect(label):
        def received():
            current = text(4)
            assert current != "Failure", (label, current)
            return current == label

        check(received, "missing response " + label)
        check(focused, "editor did not receive focus on " + label)
        time.sleep(.12)
        assert text(4) == label and focused(), label

    def select(control, target=None):
        post(handle(control), 0xf5)  # BM_CLICK
        dialog = check(lambda: windows(None, pid, "#32770"), "missing file dialog")[0]
        check(lambda: user.GetDlgItem(dialog, 1), "system dialog not ready")
        if target is None:
            post(dialog, 0x111, 2, user.GetDlgItem(dialog, 2))
            return
        assert target in (src, src.parent)
        candidates = check(lambda: windows(dialog, pid, "Edit"), "missing path field")
        assert len(candidates) == 1, len(candidates)
        path = C.create_unicode_buffer(str(target))
        result = C.c_size_t()

        def message(msg, arg, ref):
            assert user.SendMessageTimeoutW(candidates[0], msg, arg, C.addressof(ref),
                                            2, 3000, C.byref(result))

        message(12, 0, path)  # WM_SETTEXT
        value = C.create_unicode_buffer(2048)
        message(13, len(value), value)
        assert value.value == str(target)
        # IFileOpenDialog also uses the button handler to commit its edit.
        # Sending WM_COMMAND to the owner can leave that dialog open.
        post(user.GetDlgItem(dialog, 1), 0xf5)

    select(2)
    expect("Cancelled")
    select(2, src)
    expect("Loaded")
    send(5, 0xf5)
    expect("Saved")
    assert src.read_bytes() == "新内容".encode("utf-8-sig")
    check_metadata()
    src.write_text("外部修改", encoding="utf-8")
    send(5, 0xf5)
    expect("Conflict")
    assert src.read_bytes() == "外部修改".encode()
    print("ok  Win32 picker cancellation, focus, 256 KiB split, BOM preservation and conflicting save")
    select(7, src.parent)
    expect("Folder")
    send(6, 0xf5)
    expect("Repeated")
    send(9, 0xf5)
    expect("Limited")
    select(8, src)
    expect("Reused")
    assert list(src.parent.iterdir()) == [src]
    print("ok  Win32 folder picker, repeated batch, missing file, read limit and editor identity")


def main():
    if not __debug__:
        raise RuntimeError("run without -O")
    with tempfile.TemporaryDirectory(prefix="Jalium 本地 ") as tmp:
        path = Path(tmp).resolve()
        source, exe = path / "fixture.jal", path / "fixture.exe"
        source.write_text(SCENE, encoding="utf-8")
        subprocess.run(["node", "tools/ui-package.mjs", source, "--release", "--target",
                        "windows-x64", "-o", exe], cwd=ROOT, check=True)
        src = path / "材料" / "清单.jal"
        src.parent.mkdir()
        src.write_bytes(("a" * 262131 + "风.").encode("utf-8-sig"))
        with private_desktop(exe) as process:
            inspect_window(exe, 4, lambda *args: verify(*args, process.pid, src), process=process)


SCENE = r"""
use Std.UI.Window as W;
use Std.UI.Drawing as D;
use Std.UI.Accessibility as A;
use Std.UI.Controls as C;
use Std.UI.Layout as L;
use Std.UI.LocalFiles as F;
buffer tree[128]:u32;
buffer frame[4096];
buffer bytes[270000];
buffer requests[128];
buffer state[5]:u32;
request(scope)? noalloc = {
    a=F.addRead(edit requests,0,88,"清单.jal")?;
    n=F.addRead(edit requests,a,89,"缺失.txt")?;
    F.requestBatch(scope,requests[0..n],269000,42)?;
}
step(e:W.Event)? noalloc = {
    when e.kind==W.action and e.x==5 {
        do F.requestWrite(state[1],state[2],"","新内容",0,17)?;
        true=>1;
    }
    when e.kind==W.action and e.x==6 {
        do request(state[1])?;
        true=>1;
    }
    when e.kind==W.action and e.x==8 {
        do F.pick(F.file,state[1],43,"",64)?;
        true=>1;
    }
    when e.kind==W.action and e.x==9 {
        do F.requestReadWithin(state[1],"清单.jal",44,3)?;
        true=>1;
    }
    e.kind!=W.localResult=>state[0];
    r=F.result(e)?;
    r.status==F.cancelled=>2;
    r.status==F.conflict=>3;
    r.op==F.readFile and r.tag==44 and r.status==F.exhausted=>9;
    r.status!=F.ok=>fail r.status;
    when r.op==F.writeFile {
        r.tag!=17 or r.scope!=state[1] or r.version==state[2]=>fail 65;
        state[2]->r.version;
        true=>4;
    }
    current=state[3];
    n=F.receive(edit bytes,r,current)?;
    when n!=r.total {state[3]->n;true=>1;}
    state[3]->0;
    when r.op==F.file and r.tag==43 {
        r.scope!=state[1] or r.version!=state[4] or n!=23=>fail 65;
        bytes[0..10]!="清单.jal" or bytes[10]!=0 or bytes[11..n]!="外部修改"=>fail 65;
        true=>8;
    }
    state[1]->r.scope;
    when r.op==F.file {
        r.version==0 or r.tag!=2 or n!=262146 or bytes[0..10]!="清单.jal" or bytes[10]!=0=>fail 65;
        bytes[262142..262146]!="风."=>fail 65;
        state[2]->r.version;
        true=>5;
    }
    when r.op==F.folder {
        root=F.index(bytes[0..n])?;
        root.count!=1=>fail 65;
        item=F.entry(bytes[0..n],root.first)?;
        bytes[item.path..item.path+item.length]!="清单.jal"=>fail 65;
        do request(r.scope)?;
        true=>1;
    }
    r.op!=F.readBatch or r.tag!=42=>fail 65;
    content=bytes[0..n];
    first=F.document(content,4)?;
    second=F.document(content,first.nextOffset)?;
    first.tag!=88 or first.status!=F.ok or content[first.start..first.nextOffset]!="外部修改"=>fail 65;
    second.tag!=89 or second.status!=F.missing or second.nextOffset!=n=>fail 65;
    state[4]!=0 and first.version!=state[4]=>fail 65;
    when state[4]!=0 {true=>7;}
    state[4]->first.version;
    6;
}
label(status,edit dst:[u8])? noalloc = {
    box=L.Box(12,130,240,32);
    color=0xffeeeeee;
    status==0=>A.node(edit dst,4,1,A.label,0,box,14,color,"Ready","")?;
    status==1=>A.node(edit dst,4,1,A.label,0,box,14,color,"Busy","")?;
    status==2=>A.node(edit dst,4,1,A.label,0,box,14,color,"Cancelled","")?;
    status==3=>A.node(edit dst,4,1,A.label,0,box,14,color,"Conflict","")?;
    status==4=>A.node(edit dst,4,1,A.label,0,box,14,color,"Saved","")?;
    status==5=>A.node(edit dst,4,1,A.label,0,box,14,color,"Loaded","")?;
    status==6=>A.node(edit dst,4,1,A.label,0,box,14,color,"Folder","")?;
    status==7=>A.node(edit dst,4,1,A.label,0,box,14,color,"Repeated","")?;
    status==8=>A.node(edit dst,4,1,A.label,0,box,14,color,"Reused","")?;
    status==9=>A.node(edit dst,4,1,A.label,0,box,14,color,"Limited","")?;
    A.node(edit dst,4,1,A.label,0,box,14,color,"Failure","")?;
}
main noalloc = {
    e=W.receive()?;
    e.kind==0 or e.kind==W.closing=>0;
    next=step(e) catch err=>err+1000;
    state[0]->next;
    focus={e.kind==W.localResult and next>1=>A.focus;0;};
    color=0xffeeeeee;
    do D.beginFrame(edit frame,1,0xff222222)?;
    do C.begin(edit tree)?;
    screen=L.Box(0,0,e.width,e.height);
    do C.add(edit tree,1,0,A.group,0,screen)?;
    do C.emit(tree,edit frame,1,13,color,"Local","")?;
    do F.openButton(edit tree,edit frame,2,1,0,L.Box(12,12,100,32),13,color,"Open",false)?;
    do F.openButton(edit tree,edit frame,7,1,0,L.Box(124,12,100,32),13,color,"Folder",true)?;
    do A.node(edit frame,3,1,A.field,focus,L.Box(12,54,212,32),13,color,"Editor","")?;
    do A.node(edit frame,5,1,A.button,A.centered,L.Box(12,92,100,32),13,color,"Save","")?;
    do A.node(edit frame,6,1,A.button,A.centered,L.Box(124,92,100,32),13,color,"Reload","")?;
    do A.node(edit frame,8,1,A.button,A.centered,L.Box(12,166,100,32),13,color,"Reopen","")?;
    do A.node(edit frame,9,1,A.button,A.centered,L.Box(124,166,100,32),13,color,"Limit","")?;
    do label(next,edit frame)?;
    do W.present(frame)?;
    0;
}
"""

if __name__ == "__main__":
    main()
