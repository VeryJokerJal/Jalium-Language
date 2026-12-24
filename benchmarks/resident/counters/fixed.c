// Diagnostics only. Never used as the clock for the benchmark. Query
// just the launched child, at optional barriers and again before reap.
#include <errno.h>
#include <inttypes.h>
#include <libproc.h>
#include <mach/mach_time.h>
#include <signal.h>
#include <spawn.h>
#include <stdio.h>
#include <string.h>
#include <sys/resource.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

extern char **environ;

static int snapshot(pid_t child, struct rusage_info_v6 *r) {
    if (proc_pid_rusage(child, RUSAGE_INFO_V6, (rusage_info_t *)r)) {
        perror("proc_pid_rusage");
        return 0;
    }
    return 1;
}

static void counters(const struct rusage_info_v6 *r) {
#define REPORT(name) fprintf(stderr, ",\"" #name "\":%" PRIu64, r->ri_##name)
    REPORT(instructions); REPORT(cycles); REPORT(pinstructions); REPORT(pcycles);
    REPORT(user_time); REPORT(system_time); REPORT(user_ptime); REPORT(system_ptime);
    REPORT(runnable_time); REPORT(pageins); REPORT(page_wait_time_mach);
    REPORT(page_cache_hits); REPORT(diskio_bytesread); REPORT(energy_nj);
#undef REPORT
}

static int exchange(int fd, char *byte, int reply) {
    ssize_t n;
    do {
        n = reply ? write(fd, byte, 1) : read(fd, byte, 1);
    } while (n < 0 && errno == EINTR);
    return (int)n;
}

int main(int argc, char **argv) {
    int stages = argc == 3 && !strcmp(argv[1], "--markers");
    if (argc != 2 && !stages) return 64;
    mach_timebase_info_data_t tb;
    if (mach_timebase_info(&tb) != KERN_SUCCESS) return 1;
    enum { marker_fd = 55, capacity = 8 };
    int fd[2];
    posix_spawn_file_actions_t actions;
    if (stages && (socketpair(AF_UNIX, SOCK_STREAM, 0, fd) ||
                   fd[0] == marker_fd || fd[1] == marker_fd ||
                   posix_spawn_file_actions_init(&actions) ||
                   posix_spawn_file_actions_adddup2(&actions, fd[1], marker_fd) ||
                   posix_spawn_file_actions_addclose(&actions, fd[0]) ||
                   posix_spawn_file_actions_addclose(&actions, fd[1]))) return 1;
    pid_t child;
    uint64_t begin = mach_absolute_time();
    int error = posix_spawn(&child, argv[argc-1], stages ? &actions : NULL,
                            NULL, argv+argc-1, environ);
    if (error) { errno = error; perror("posix_spawn"); return 1; }
    struct rusage_info_v6 samples[capacity] = {0};
    uint64_t at[capacity];
    int count = 0, failed = 0;
    if (stages) {
        signal(SIGPIPE, SIG_IGN);
        posix_spawn_file_actions_destroy(&actions);
        close(fd[1]);
        int n;
        char byte;
        while ((n = exchange(fd[0], &byte, 0)) > 0) {
            if (count == capacity) { failed = 1; break; }
            at[count] = mach_absolute_time();
            if (!snapshot(child, &samples[count++]) || exchange(fd[0], &byte, 1) != 1) {
                failed = 1;
                break;
            }
        }
        close(fd[0]);
        if (!count || n < 0) failed = 1;
    }
    siginfo_t info = {0};
    int ok;
    do { ok = waitid(P_PID, child, &info, WEXITED|WNOWAIT); } while (ok < 0 && errno == EINTR);
    uint64_t ready = mach_absolute_time();
    struct rusage_info_v6 r = {0};
    if (ok < 0 || !snapshot(child, &r)) failed = 1;
    struct rusage u;
    int status;
    pid_t waited;
    do { waited = wait4(child, &status, 0, &u); } while (waited < 0 && errno == EINTR);
    if (failed || waited != child || !WIFEXITED(status) || WEXITSTATUS(status)) return 1;
    uint64_t stopped = mach_absolute_time();
    fprintf(stderr, "{\"timebase\":[%u,%u],\"user_us\":%lld,\"sys_us\":%lld,"
                    "\"minor_faults\":%ld,\"major_faults\":%ld,\"rss\":%ld,"
                    "\"involuntary\":%ld,\"voluntary\":%ld,"
                    "\"proc_start_abstime\":%" PRIu64 ",\"proc_exit_abstime\":%" PRIu64,
            tb.numer, tb.denom, 1000000LL*u.ru_utime.tv_sec+u.ru_utime.tv_usec,
            1000000LL*u.ru_stime.tv_sec+u.ru_stime.tv_usec, u.ru_minflt, u.ru_majflt,
            u.ru_maxrss, u.ru_nivcsw, u.ru_nvcsw, r.ri_proc_start_abstime, r.ri_proc_exit_abstime);
    fprintf(stderr, ",\"begin\":%" PRIu64 ",\"ready\":%" PRIu64 ",\"end\":%" PRIu64,
            begin, ready, stopped);
    counters(&r);
    fprintf(stderr, ",\"markers\":[");
    for (int i = 0; i < count; ++i) {
        fprintf(stderr, "%s{\"at\":%" PRIu64, i ? "," : "", at[i]);
        counters(&samples[i]);
        fprintf(stderr, "}");
    }
    fprintf(stderr, "]}\n");
    return !r.ri_instructions || !r.ri_cycles;
}
