// Framed control for the three dynamic variants. Linux and macOS targets
// in this test are little endian. Read and write a whole frame per batch.
#include <stdint.h>
#include <errno.h>
#include <unistd.h>
#include <string.h>

#if CASE == 7
static unsigned char data[2560];
static void run(void) {
    for (unsigned row = 0; row < 256; ++row) {
        unsigned char *b = data + row * 10;
        for (unsigned k = 0; k < 9; ++k) {
            for (unsigned j = 0; j < 9 - k; ++j) {
                unsigned char a = b[j], c = b[j + 1];
                if (a > c) {
                    b[j] = c;
                    b[j + 1] = a;
                }
            }
        }
    }
}
#define RESULT data
#elif CASE == 8
static unsigned char data[256];
static uint32_t out[512];
static uint32_t fib(uint32_t n) {
    return n < 2 ? n : fib(n - 1) + fib(n - 2);
}
static uint32_t fac(uint32_t n) {
    return n < 2 ? 1 : n * fac(n - 1);
}
static void run(void) {
    for (unsigned i = 0; i < 256; ++i) {
        uint32_t v = data[i] % 11;
        out[2 * i] = fib(12 + v);
        out[2 * i + 1] = fac(v);
    }
}
#define RESULT out
#elif CASE == 15
static int64_t data[512];
static void run(void) {
    for (unsigned i = 0; i < 256; ++i) {
        int64_t a = data[2 * i], b = data[2 * i + 1];
        if (!b || (a == INT64_MIN && b == -1)) _exit(71);
        data[2 * i] = a / b;
        data[2 * i + 1] = a % b;
    }
}
#define RESULT data
#else
#error Set CASE to 7, 8 or 15
#endif

int main(void) {
    for (;;) {
        for (size_t pos = 0; pos < sizeof data; ) {
            ssize_t n = read(0, (unsigned char *)data + pos, sizeof data - pos);
            if (n == 0) return pos ? 65 : 0;
            if (n < 0) {
                if (errno == EINTR) continue;
                return 73;
            }
            pos += (size_t)n;
        }
        run();
        for (size_t pos = 0; pos < sizeof RESULT; ) {
            ssize_t n = write(1, (unsigned char *)RESULT + pos, sizeof RESULT - pos);
            if (n < 0 && errno == EINTR) continue;
            if (n <= 0) return 73;
            pos += (size_t)n;
        }
    }
}
