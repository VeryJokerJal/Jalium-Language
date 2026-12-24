#include "roundtrip.h"
#include <assert.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

uint64_t check_values(int8_t a, int16_t b, int32_t c, int64_t d,
                      uint8_t e, uint16_t f, uint32_t g, uint64_t h,
                      float i, double j, uint8_t k) {
    assert(a == -123 && b == -30000 && c == -123456 && d == INT64_MIN);
    assert(e == 254 && f == 60000 && g == UINT32_MAX && h == UINT64_MAX);
    assert(i == 1.25f && j == -1.5 && k == 1);
    return UINT64_C(0xfacefeed12345678);
}

void offset_words(uint32_t *values, uint32_t count, uint32_t n) {
    assert(count == 2 && (uintptr_t)values % 4 == 0);
    for (uint32_t i=0; i<count; ++i) values[i] += n;
}
uint32_t count_bytes(const uint8_t *data, uint32_t count) {
    assert(count == 5 && memcmp(data, "a\0\xe4\xb8\xad", 5) == 0);
    return count;
}
double half(double x) { return x/2; }
uint8_t invert(uint8_t b) { return b ? 0 : 255; }
float echo_float(float v) { return v; }
uint32_t reenter(void) { return words(1); }

int main(void) {
    assert(mixed(-123, -30000, -123456, INT64_MIN, 254, 60000, UINT32_MAX,
                 UINT64_MAX, 1.25f, -1.5, 123) == UINT64_C(0xfacefeed12345678));
    assert(literal() == 5 && scaled(28.0) == 42.0);
    assert(opposite(0) == 1 && opposite(1) == 0);
    uint32_t bits = UINT32_C(0x80000000);
    float zero;
    memcpy(&zero, &bits, 4);
    zero = float_bits(zero);
    memcpy(&bits, &zero, 4);
    assert(bits == UINT32_C(0x80000000));
    for (int i=0; i<50; ++i) {
        assert(words(i) == 40u+2u*i);
        assert(nested() == 52 && jal_last_status() == 0);
        assert(div_word(0) == 0 && jal_last_status() == 70);
        assert(div_word(2) == 42 && jal_last_status() == 0);
        assert(stop_code(23) == 0 && jal_last_status() == 23);
    }
    uint32_t data[] = {42, 21};
    assert(take(NULL, 1) == 0 && jal_last_status() == 22);
    assert(take(NULL, 0) == 0 && jal_last_status() == 0);
    assert(take(data, UINT32_MAX) == 0 && jal_last_status() == 71);
    assert(commit(data, 2, 2) == 0 && jal_last_status() == 71 && data[0] == 42);
    assert(commit(data, 2, 1) == 21 && jal_last_status() == 0 && data[0] == 55);
    const uint32_t n = (1u<<26)+1;
    uint8_t *large = calloc(n,1);
    assert(large);
    large[n-1] = 42;
    assert(last_byte(large,n) == 42 && jal_last_status() == 0);
    free(large);
    uint8_t bytes[] = {1,2,3,4};
    assert(alias_check(bytes,2,bytes+1,2) == 0 && jal_last_status() == 22);
    assert(alias_check(bytes,2,bytes+2,2) == 2 && jal_last_status() == 0 && bytes[2] == 1);
    puts("ok");
}
