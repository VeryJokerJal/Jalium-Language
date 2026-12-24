// xctrace's launcher opens a terminal. Install the exact regular file
// and a fresh output file before exec, keeping the traced PID.
#include <fcntl.h>
#include <stdio.h>
#include <unistd.h>

int main(int argc, char **argv) {
    if (argc != 4) return 64;
    int input = open(argv[2], O_RDONLY);
    int output = open(argv[3], O_WRONLY | O_CREAT | O_EXCL, 0600);
    if (input < 0 || output < 0 || dup2(input, 0) < 0 || dup2(output, 1) < 0) {
        perror("open or dup2");
        return 77;
    }
    if (input > 2) close(input);
    if (output > 2) close(output);
    argv[2] = NULL;
    execv(argv[1], argv + 1);
    perror("execv");
    return 78;
}
