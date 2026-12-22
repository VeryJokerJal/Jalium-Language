// Linux only. Fork from a small process so Python's source buffers don't
// inflate the child's peak RSS. The parent consumes timings on fd 3+.
#include <stdio.h>
#include <stdlib.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>
#include <sys/resource.h>
#include <errno.h>

int main(int argc, char **argv) {
    if (argc < 3) return 64;
    int fd = atoi(argv[1]);
    struct timespec start, end;
    struct rusage usage;
    int status;
    if (clock_gettime(CLOCK_MONOTONIC, &start)) return 1;
    pid_t child = fork();
    if (child < 0) return 1;
    if (!child) {
        close(fd);
        execvp(argv[2], argv + 2);
        _exit(127);
    }
    while (wait4(child, &status, 0, &usage) < 0)
        if (errno != EINTR) return 1;
    if (clock_gettime(CLOCK_MONOTONIC, &end)) return 1;
    if (!WIFEXITED(status) || WEXITSTATUS(status)) return 1;
    double ms = (end.tv_sec-start.tv_sec)*1000.0 + (end.tv_nsec-start.tv_nsec)/1e6;
    return dprintf(fd, "%.6f %ld\n", ms, usage.ru_maxrss * 1024L) < 0;
}
