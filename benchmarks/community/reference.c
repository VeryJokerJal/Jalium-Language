// C11 control for the same 17 tasks. Build each case independently
// with -DCASE=N. Use only the C implementation and the platform libc.
#include <inttypes.h>
#include <stdint.h>
#include <stdio.h>

#if CASE == 5
static int32_t absw(int32_t n) { return n < 0 ? -n : n; }
#elif CASE == 8
static uint32_t fib(uint32_t n) {
    return n < 2 ? n : fib(n - 1) + fib(n - 2);
}
static uint32_t fac(uint32_t n) {
    return n < 2 ? 1 : n * fac(n - 1);
}
#elif CASE == 9
static uint32_t counter = 42;
static void twice(void) { counter *= 2; }
#elif CASE == 10
static uint32_t values[3];
static void fill(void) {
    for (unsigned i = 0; i < 3; ++i) values[i] = 11 * (i + 1);
}
#elif CASE == 11
struct Pt { uint32_t x, y; };
#elif CASE == 12
// A standard C assertion aborts. Match the specified observable exit code.
#define CHECK(condition) do { if (!(condition)) return 57; } while (0)
#elif CASE == 14
static int32_t negate(int32_t n) { return -n; }
#elif CASE == 15
static int divide(int64_t n, int64_t d) {
    if (!(n < 0)) return 57;
    printf("%" PRId64 "\n%" PRId64 "\n", n / d, n % d);
    return 0;
}
#endif

int main(void) {
#if CASE == 1
    printf("hello %d\n", 12345);
#elif CASE == 2
    printf("%d\n", 2 + 3 * 6 - 8 / 4);
#elif CASE == 3
    uint32_t x = 240, y = 60;
    printf("%" PRIu32 "\n%" PRIu32 "\n%" PRIu32 "\n", x & y, x | y, x ^ y);
#elif CASE == 4
    printf("%d\n%d\n%d\n", 3 << 2, 3 >> 1, ~3);
#elif CASE == 5
    printf("%d\n%" PRId32 "\n", 5 & 1, absw(-5));
#elif CASE == 6
    uint32_t sum = 0, i = 1;
    while (i <= 100) sum += i++;
    printf("%" PRIu32 "\n", sum);
#elif CASE == 7
    uint32_t b[] = {5,3,9,1,7,2,8,0,6,4};
    for (unsigned k = 0; k < 9; ++k) {
        for (unsigned j = 0; j < 9 - k; ++j) {
            if (b[j] > b[j + 1]) {
                uint32_t t = b[j];
                b[j] = b[j + 1];
                b[j + 1] = t;
            }
        }
    }
    for (unsigned i = 0; i < 10; ++i) printf("%" PRIu32 "\n", b[i]);
#elif CASE == 8
    printf("%" PRIu32 "\n%" PRIu32 "\n", fib(20), fac(10));
#elif CASE == 9
    printf("%" PRIu32 "\n", counter);
    twice();
    printf("%" PRIu32 "\n", counter);
#elif CASE == 10
    fill();
    printf("%" PRIu32 "\n", values[1]);
#elif CASE == 11
    struct Pt point = {3,4};
    printf("%" PRIu32 "\n%" PRIu32 "\n", point.x, point.y);
    point.x = point.x * 6 + point.y;
    printf("%" PRIu32 "\n", point.x);
#elif CASE == 12
    CHECK(1 == 1);
    puts("1");
    CHECK(1 == 2);
    puts("2");
#elif CASE == 13
    puts("1");
    goto done;
    puts("2");
done:
    puts("3");
#elif CASE == 14
    printf("%" PRId32 "\n", negate(7));
#elif CASE == 15
    return divide(-7, 2);
#elif CASE == 16
    // C integer promotion, followed by the specified unsigned narrowing.
    uint8_t a = 200, b = 100;
    printf("%u\n", (unsigned)(uint8_t)(a + b));
#elif CASE == 17
    uint32_t count = 0;
    for (unsigned a = 0; a < 2; ++a)
        for (unsigned b = 0; b < 2; ++b)
            for (unsigned c = 0; c < 2; ++c)
                for (unsigned d = 0; d < 3; ++d) ++count;
    printf("%" PRIu32 "\n", (((((count + 3) * 2) / 3) + 7)));
#else
#error Set CASE to a number in 1..17
#endif
    return 0;
}
