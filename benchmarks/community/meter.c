// Run one command from a small process. Its resource high-water mark
// must not include a Python interpreter. The application uses stdout for
// data and diagnostics. Only the observer writes the measurement to stderr.
#include <errno.h>
#include <spawn.h>
#include <stdio.h>
#include <sys/resource.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

extern char **environ;

int main(int argc, char **argv) {
    if (argc < 2) return 64;
    int status;
    struct rusage usage;
    struct timespec start, end;
#ifndef __linux__
    posix_spawn_file_actions_t files;
    if (posix_spawn_file_actions_init(&files) ||
        posix_spawn_file_actions_adddup2(&files, STDOUT_FILENO, STDERR_FILENO)) return 1;
#endif
    pid_t pid;
    if (clock_gettime(CLOCK_MONOTONIC, &start)) return 1;
#if defined(__linux__)
    // posix_spawn may use CLONE_VM on Linux. With vfork the child can
    // inherit the observer's shared high-water mark, larger than the
    // entire application. Use the same fork/exec as native_scale_meter.
    pid = fork();
    if (pid < 0) return 1;
    if (!pid) {
        if (dup2(STDOUT_FILENO, STDERR_FILENO) < 0) _exit(126);
        execve(argv[1], argv + 1, environ);
        _exit(127);
    }
#else
    if (posix_spawn(&pid, argv[1], &files, NULL, argv + 1, environ)) return 1;
#endif
    while (wait4(pid, &status, 0, &usage) < 0)
        if (errno != EINTR) return 1;
    if (clock_gettime(CLOCK_MONOTONIC, &end)) return 1;
#ifndef __linux__
    posix_spawn_file_actions_destroy(&files);
#endif
    if (!WIFEXITED(status) && !WIFSIGNALED(status)) return 1;
    int result = WIFEXITED(status) ? WEXITSTATUS(status) : -WTERMSIG(status);
    long long ns = (end.tv_sec - start.tv_sec) * 1000000000LL + end.tv_nsec - start.tv_nsec;
    return fprintf(stderr, "%d %lld %ld\n", result, ns, usage.ru_maxrss) < 0;
}
