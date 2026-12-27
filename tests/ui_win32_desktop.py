"""Private Win32 desktop for integration checks that require an idle pointer."""
import ctypes as C
import subprocess
import uuid
from contextlib import contextmanager
from ctypes import wintypes as W
from pathlib import Path

import _winapi

user = C.WinDLL("user32", use_last_error=True)
kernel = C.WinDLL("kernel32", use_last_error=True)
user.CreateDesktopW.argtypes = [W.LPCWSTR, W.LPCWSTR, C.c_void_p, W.DWORD, W.DWORD, C.c_void_p]
user.CreateDesktopW.restype = W.HANDLE
user.GetThreadDesktop.argtypes = [W.DWORD]
user.GetThreadDesktop.restype = W.HANDLE
user.SetThreadDesktop.argtypes = [W.HANDLE]
user.CloseDesktop.argtypes = [W.HANDLE]
user.AttachThreadInput.argtypes = [W.DWORD, W.DWORD, W.BOOL]
user.GetCursor.restype = W.HANDLE
tid = kernel.GetCurrentThreadId
tid.restype = W.DWORD


class Startup(C.Structure):
    _fields_ = [("size", W.DWORD), ("reserved", W.LPWSTR), ("desktop", W.LPWSTR),
                ("title", W.LPWSTR), ("geometry", W.DWORD * 8), ("show", W.WORD),
                ("reserved_len", W.WORD), ("reserved_ptr", C.c_void_p), ("stdio", W.HANDLE * 3)]


class Process(C.Structure):
    _fields_ = [("process", W.HANDLE), ("thread", W.HANDLE), ("pid", W.DWORD), ("tid", W.DWORD)]

    def poll(self):
        if _winapi.WaitForSingleObject(self.process, 0) != _winapi.WAIT_TIMEOUT:
            return _winapi.GetExitCodeProcess(self.process)

    def wait(self, timeout=None):
        ms = _winapi.INFINITE if timeout is None else int(timeout * 1000)
        if _winapi.WaitForSingleObject(self.process, ms) == _winapi.WAIT_TIMEOUT:
            raise subprocess.TimeoutExpired(self.pid, timeout)
        return self.poll()

    def terminate(self):
        _winapi.TerminateProcess(self.process, 1)


kernel.CreateProcessW.argtypes = [W.LPCWSTR, W.LPWSTR, C.c_void_p, C.c_void_p, W.BOOL, W.DWORD,
                                   C.c_void_p, W.LPCWSTR, C.POINTER(Startup), C.POINTER(Process)]


@contextmanager
def private_desktop(exe):
    exe = Path(exe).resolve()
    # Specify lpDesktop explicitly. Inheriting just an HDESK can still
    # place a GUI app on the default desktop.
    original = user.GetThreadDesktop(tid())
    name = "JaliumTest" + uuid.uuid4().hex
    # Read and write local objects, create windows and enumerate this desktop.
    desk = user.CreateDesktopW(name, None, None, 0, 0xC3, None)
    if not desk:
        raise C.WinError(C.get_last_error())
    app = Process()
    try:
        if not user.SetThreadDesktop(desk):
            raise C.WinError(C.get_last_error())
        info = Startup(size=C.sizeof(Startup), desktop=name)
        command = C.create_unicode_buffer(subprocess.list2cmdline([exe]))
        if not kernel.CreateProcessW(str(exe), command, None, None, False, 0, None, None,
                                     C.byref(info), C.byref(app)):
            raise C.WinError(C.get_last_error())
        _winapi.CloseHandle(app.thread)
        yield app
    finally:
        if app.process:
            if app.poll() is None:
                app.terminate()
                app.wait(timeout=5)
            _winapi.CloseHandle(app.process)
        if not user.SetThreadDesktop(original) or not user.CloseDesktop(desk):
            raise C.WinError(C.get_last_error())


@contextmanager
def app_cursor(hwnd):
    # Only join the input queue belonging to the new test application.
    # The global cursor can change as the user works on another desktop.
    owner = user.GetWindowThreadProcessId(W.HWND(hwnd), None)
    if not user.AttachThreadInput(tid(), owner, True):
        raise C.WinError(C.get_last_error())
    try:
        yield user.GetCursor
    finally:
        if not user.AttachThreadInput(tid(), owner, False):
            raise C.WinError(C.get_last_error())
