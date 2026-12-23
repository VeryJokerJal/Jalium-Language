// R15 with space for two frames. Never block waiting for the next frame
// once one is complete. Publish all preceding frames even on an error.
#include <stdint.h>
#include <errno.h>
#include <unistd.h>
#include <string.h>

enum { frame = 4096 };
static int64_t data[1024];

static void publish(size_t count) {
    const unsigned char *bytes = (const unsigned char *)data;
    for (size_t pos = 0; pos < count; ) {
        ssize_t n = write(1, bytes + pos, count - pos);
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) _exit(73);
        pos += (size_t)n;
    }
}

int main(void) {
    unsigned char *bytes = (unsigned char *)data;
    size_t used = 0;
    for (;;) {
        ssize_t n = read(0, bytes + used, sizeof data - used);
        if (n == 0) return used ? 65 : 0;
        if (n < 0) {
            if (errno == EINTR) continue;
            return 73;
        }
        used += (size_t)n;
        if (used < frame) continue;
        size_t processed = used / frame * frame;
        for (size_t base = 0; base < processed; base += frame) {
            int64_t *p = data + base / sizeof *data;
            for (unsigned i = 0; i < 256; ++i) {
                int64_t a = p[2 * i], b = p[2 * i + 1];
                if (!b || (a == INT64_MIN && b == -1)) {
                    publish(base);
                    return 71;
                }
                p[2 * i] = a / b;
                p[2 * i + 1] = a % b;
            }
        }
        publish(processed);
        used -= processed;
        if (used) memmove(bytes, bytes + processed, used);
    }
}
