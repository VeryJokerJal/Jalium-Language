"""Send messages only to the packaged pointer probe owned by this test."""
import sys
from ui_win32 import inspect_window


def verify(handle, send, text):
    def click(x, count):
        point = (200 << 16) | x
        send(0, 0x201, 1, point)
        send(0, 0x202, 0, point)
        label = text(2)
        assert label == f"Press {count} 0", (count, label)

    for count in (1, 2, 3, 1):
        click(200, count)
    # A layout-induced hover at the system cursor can arrive while the
    # canvas owns capture. It has no pressed button and must not drag.
    send(0, 0x201, 1, (200 << 16) | 230)
    send(0, 0x200, 0, (230 << 16) | 280)
    send(0, 0x202, 0, (200 << 16) | 230)
    click(230, 2)
    click(250, 1)
    send(0, 0x201, 1, (200 << 16) | 250)
    send(0, 0x200, 1, (230 << 16) | 280)
    send(0, 0x202, 0, (200 << 16) | 250)
    click(250, 1)
    print("ok  Win32 double, triple, rollover, distance and drag cancellation")


if __name__ == "__main__":
    inspect_window(sys.argv[1], 10, verify)
