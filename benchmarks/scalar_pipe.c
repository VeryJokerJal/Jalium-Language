// One request at a time on a process that has already started.
// Python prepares the inputs and pipe descriptors. Only the write and
// the reads through the last response byte are between the two clocks.
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

// Preserve sub-microsecond differences on the macOS host.
#ifdef __APPLE__
#define PIPE_CLOCK CLOCK_MONOTONIC_RAW
#else
#define PIPE_CLOCK CLOCK_MONOTONIC
#endif

static int transfer(int fd, unsigned char *p, size_t n, int sending) {
    while (n) {
        ssize_t k = sending ? write(fd, p, n) : read(fd, p, n);
        if (k < 0 && errno == EINTR) continue;
        if (k <= 0) return 0;
        n -= (size_t)k;
        p += k;
    }
    return 1;
}

int main(int argc, char **argv) {
    unsigned char data[256], expected[256*11], response[256*11];
    struct timespec start, end;
    if (argc < 3 || argc%2 != 1) return 64;
    for (;;) {
        int index = getchar();
        if (index == EOF) return ferror(stdin) ? 74 : 0;
        unsigned char count[2];
        if (2*index+2 >= argc || fread(count, 1, 2, stdin) != 2) return 65;
        size_t size = count[0] + 256u*count[1];
        if (size < sizeof(data) || size > sizeof(response) ||
            fread(data, 1, sizeof(data), stdin) != sizeof(data) ||
            fread(expected, 1, size, stdin) != size) return 65;
        int input = atoi(argv[1+2*index]), output = atoi(argv[2+2*index]);
        if (input < 3 || output < 3) return 64;
        if (clock_gettime(PIPE_CLOCK, &start)) return 71;
        if (!transfer(input, data, sizeof(data), 1) ||
            !transfer(output, response, size, 0)) return 74;
        if (clock_gettime(PIPE_CLOCK, &end)) return 71;
        if (memcmp(response, expected, size)) return 65;
        long long ns = 1000000000LL*(end.tv_sec-start.tv_sec) + end.tv_nsec-start.tv_nsec;
        if (printf("%lld\n", ns) < 0) return 74;
    }
}
